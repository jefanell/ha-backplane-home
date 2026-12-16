"""Backplane - live SNMP switch visualization for Home Assistant."""

from __future__ import annotations

import asyncio
from datetime import timedelta
from pathlib import Path

import voluptuous as vol

from homeassistant.components.frontend import (
    DATA_EXTRA_MODULE_URL,
    add_extra_js_url,
    remove_extra_js_url,
)
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry, SOURCE_INTEGRATION_DISCOVERY
from homeassistant.const import CONF_HOST, Platform
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant, ServiceCall, ServiceResponse, SupportsResponse
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv, discovery_flow
from homeassistant.helpers.storage import Store
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.helpers.typing import ConfigType

from .const import CARD_FILENAME, DEFAULT_PORT, DOMAIN, FMC_ROUTE_POLL_INTERVAL, URL_BASE, VERSION
from .coordinator import BackplaneCoordinator, _neighbor_identity
from .fmc_routes import FmcApiError
from .health import render_report
from .snmp import parse_oid, oid_str

PLATFORMS: list[Platform] = [Platform.SENSOR, Platform.BINARY_SENSOR, Platform.BUTTON]

CONFIG_SCHEMA = cv.config_entry_only_config_schema(DOMAIN)

type BackplaneConfigEntry = ConfigEntry[BackplaneCoordinator]


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Serve the bundled Lovelace card and load it in every dashboard."""
    www = Path(__file__).parent / "www"
    await hass.http.async_register_static_paths(
        [StaticPathConfig(URL_BASE, str(www), cache_headers=False)]
    )
    card_url_prefix = f"{URL_BASE}/{CARD_FILENAME}?v="
    # Versioned URLs accumulate in Home Assistant's extra module registry.
    # Since the card guards customElements.define(), an older URL loaded first
    # would otherwise keep the previous implementation active after upgrades.
    registered_modules = hass.data.get(DATA_EXTRA_MODULE_URL)
    for registered_url in tuple(getattr(registered_modules, "urls", ())):
        if registered_url.startswith(card_url_prefix):
            remove_extra_js_url(hass, registered_url)
    add_extra_js_url(hass, f"{card_url_prefix}{VERSION}")
    ignored_store: Store[dict[str, list[str]]] = Store(hass, 1, f"{DOMAIN}.ignored_neighbors")
    ignored_data = await ignored_store.async_load() or {}
    manual_store: Store[dict[str, list[dict[str, str]]]] = Store(hass, 1, f"{DOMAIN}.manual_links")
    manual_data = await manual_store.async_load() or {}
    domain_data = hass.data.setdefault(DOMAIN, {})
    domain_data["ignored_store"] = ignored_store
    domain_data["ignored_neighbors"] = set(ignored_data.get("hosts", []))
    domain_data["ignored_neighbor_names"] = set(ignored_data.get("names", []))
    domain_data["manual_store"] = manual_store
    domain_data["manual_links"] = manual_data.get("links", [])

    async def _get_manual_links(_: ServiceCall) -> ServiceResponse:
        return {"links": list(domain_data.get("manual_links", []))}

    async def _save_manual_links(links: list[dict[str, str]]) -> None:
        domain_data["manual_links"] = links
        await manual_store.async_save({"links": links})

    async def _add_manual_link(call: ServiceCall) -> ServiceResponse:
        """Persist a user-created connection between two Backplane devices."""
        entity_a = call.data["entity_a"].strip()
        entity_b = call.data["entity_b"].strip()
        if entity_a == entity_b:
            raise vol.Invalid("Choose two different devices")
        for entity_id in (entity_a, entity_b):
            state = hass.states.get(entity_id)
            if not entity_id.startswith("sensor.") or not state or state.attributes.get("backplane") is not True:
                raise vol.Invalid(f"{entity_id} is not a Backplane device")
        link = {
            "id": call.data["id"].strip()[:64],
            "entity_a": entity_a,
            "entity_b": entity_b,
            "port_a": call.data.get("port_a", "").strip()[:128],
            "port_b": call.data.get("port_b", "").strip()[:128],
        }
        if not link["id"]:
            raise vol.Invalid("A link ID is required")
        links = [item for item in domain_data.get("manual_links", []) if item.get("id") != link["id"]]
        links.append(link)
        await _save_manual_links(links)
        return {"links": links}

    async def _remove_manual_link(call: ServiceCall) -> ServiceResponse:
        link_id = call.data["id"].strip()
        links = [item for item in domain_data.get("manual_links", []) if item.get("id") != link_id]
        await _save_manual_links(links)
        return {"links": links}

    async def _health_report(call: ServiceCall) -> ServiceResponse:
        devices = []
        for entry in hass.config_entries.async_entries(DOMAIN):
            if entry.state is not ConfigEntryState.LOADED:
                continue
            data = entry.runtime_data.view()
            if not data:
                continue
            devices.append({"title": entry.title, **data})
        devices.sort(key=lambda d: d["health"]["score"])
        report_html, report_text = render_report(devices)
        return {
            "html": report_html,
            "text": report_text,
            "devices": [
                {
                    "title": d["title"],
                    "host": d["system"]["host"],
                    "score": d["health"]["score"],
                    "grade": d["health"]["grade"],
                    "findings": d["health"]["findings"],
                    "online": (d.get("conn") or {}).get("online", True),
                    "outages_24h": (d.get("conn") or {}).get("outages_24h", 0),
                }
                for d in devices
            ],
        }

    async def _snmp_walk(call: ServiceCall) -> ServiceResponse:
        """Run a bounded read-only SNMP walk against a configured device."""
        host = call.data["host"].strip()
        matching_entry = next(
            (
                entry
                for entry in hass.config_entries.async_entries(DOMAIN)
                if entry.data.get(CONF_HOST) == host
                and entry.state is ConfigEntryState.LOADED
            ),
            None,
        )
        if matching_entry is None:
            raise vol.Invalid("Host must match a loaded Backplane device")

        oid_text = call.data["oid"].strip().lstrip(".")
        if not oid_text or any(
            not part.isascii() or not part.isdigit() for part in oid_text.split(".")
        ):
            raise vol.Invalid("OID must be a numeric dotted OID")
        try:
            base = parse_oid(oid_text)
        except (TypeError, ValueError) as err:
            raise vol.Invalid("OID must be a numeric dotted OID") from err
        if (
            len(base) < 2
            or base[0] not in (0, 1, 2)
            or base[1] < 0
            or (base[0] < 2 and base[1] > 39)
            or len(base) > 128
            or any(part < 0 or part > 0xFFFFFFFF for part in base)
        ):
            raise vol.Invalid("OID is not a valid numeric OID")

        limit = call.data["max_results"]
        coordinator = matching_entry.runtime_data
        # Fetch one extra row to distinguish a complete table from a result
        # truncated at the caller's limit.
        values = await coordinator.client.walk(base, max_results=limit + 1)

        ordered = list(values.items())
        truncated = len(ordered) > limit

        def format_value(value: object) -> str | int | float | None:
            if isinstance(value, bytes):
                try:
                    decoded = value.decode("utf-8")
                except UnicodeDecodeError:
                    return "0x" + value[:256].hex() + ("…" if len(value) > 256 else "")
                if all(char.isprintable() or char in "\r\n\t" for char in decoded):
                    return decoded[:1024] + ("…" if len(decoded) > 1024 else "")
                return "0x" + value[:256].hex() + ("…" if len(value) > 256 else "")
            if isinstance(value, tuple) and all(isinstance(part, int) for part in value):
                return "." + oid_str(value)
            if isinstance(value, (str, int, float)) or value is None:
                return value
            return str(value)

        return {
            "host": host,
            "oid": "." + oid_str(base),
            "count": min(len(ordered), limit),
            "truncated": truncated,
            "results": [
                {"oid": "." + oid_str(base + suffix), "value": format_value(value)}
                for suffix, value in ordered[:limit]
            ],
        }

    hass.services.async_register(
        DOMAIN, "health_report", _health_report, supports_response=SupportsResponse.ONLY
    )
    hass.services.async_register(
        DOMAIN,
        "snmp_walk",
        _snmp_walk,
        schema=vol.Schema(
            {
                vol.Required("host"): cv.string,
                vol.Required("oid"): cv.string,
                vol.Optional("max_results", default=200): vol.All(
                    vol.Coerce(int), vol.Range(min=1, max=500)
                ),
            }
        ),
        supports_response=SupportsResponse.ONLY,
    )

    async def _refresh_routes(call: ServiceCall) -> None:
        """Force an immediate live route query for one FMC-managed firewall."""
        state = hass.states.get(call.data["entity_id"])
        if state is None or state.attributes.get("backplane") is not True:
            raise HomeAssistantError("Choose a Backplane device entity")
        host = (state.attributes.get("system") or {}).get("host")
        coordinator = next(
            (
                entry.runtime_data
                for entry in hass.config_entries.async_entries(DOMAIN)
                if entry.state is ConfigEntryState.LOADED
                and getattr(entry, "runtime_data", None)
                and entry.runtime_data.host == host
            ),
            None,
        )
        if coordinator is None:
            raise HomeAssistantError("Backplane device is not loaded")
        try:
            await coordinator.async_refresh_routes()
        except FmcApiError as err:
            raise HomeAssistantError(str(err)) from err

    hass.services.async_register(
        DOMAIN,
        "refresh_routes",
        _refresh_routes,
        schema=vol.Schema({vol.Required("entity_id"): cv.entity_id}),
    )

    async def _scan_lldp(_: ServiceCall) -> None:
        """Refresh LLDP/CDP neighbor tables on every configured switch."""
        coordinators = [
            entry.runtime_data
            for entry in hass.config_entries.async_entries(DOMAIN)
            if entry.state is ConfigEntryState.LOADED and getattr(entry, "runtime_data", None)
        ]
        await asyncio.gather(
            *(coordinator.async_scan_lldp() for coordinator in coordinators),
            return_exceptions=True,
        )

    async def _add_neighbor(call: ServiceCall) -> None:
        """Open setup for a discovered LLDP/CDP neighbor at its management address."""
        host = call.data["host"].strip()
        requested_name = call.data.get("name", "").strip()
        configured = {
            entry.data.get("host")
            for entry in hass.config_entries.async_entries(DOMAIN)
        }
        if not host or host in configured:
            return

        for entry in hass.config_entries.async_entries(DOMAIN):
            if entry.state is not ConfigEntryState.LOADED:
                continue
            coordinator = getattr(entry, "runtime_data", None)
            if coordinator is None or coordinator.static is None:
                continue
            neighbor = next(
                (
                    item for item in coordinator.static.neighbors.values()
                    if item.get("ip") == host
                    or (
                        requested_name
                        and _neighbor_identity(item.get("name", "")) == _neighbor_identity(requested_name)
                    )
                ),
                None,
            )
            if neighbor is None:
                continue
            if any(
                flow.get("context", {}).get("unique_id") == f"{host}:{DEFAULT_PORT}"
                for flow in hass.config_entries.flow.async_progress_by_handler(
                    DOMAIN, match_context={"source": SOURCE_INTEGRATION_DISCOVERY}
                )
            ):
                return
            discovery_flow.async_create_flow(
                hass,
                DOMAIN,
                context={"source": SOURCE_INTEGRATION_DISCOVERY},
                data={
                    "host": host,
                    "name": neighbor.get("name") or requested_name or host,
                    "source_entry": entry.entry_id,
                },
            )
            return

    async def _ignore_neighbor(call: ServiceCall) -> None:
        """Persist an LLDP/CDP address so discovery never offers it again."""
        host = call.data["host"].strip()
        name = _neighbor_identity(call.data.get("name", ""))
        data = hass.data.setdefault(DOMAIN, {})
        ignored = data.setdefault("ignored_neighbors", set())
        ignored_names = data.setdefault("ignored_neighbor_names", set())
        changed = host not in ignored or (name and name not in ignored_names)
        if not changed:
            return
        ignored.add(host)
        if name:
            ignored_names.add(name)
        store = data.get("ignored_store")
        if store is not None:
            await store.async_save({"hosts": sorted(ignored), "names": sorted(ignored_names)})
        for entry in hass.config_entries.async_entries(DOMAIN):
            coordinator = getattr(entry, "runtime_data", None)
            if coordinator is not None:
                coordinator._withdraw_suggestion(host)
        for flow in hass.config_entries.flow.async_progress_by_handler(
            DOMAIN, match_context={"source": SOURCE_INTEGRATION_DISCOVERY}
        ):
            if flow.get("context", {}).get("unique_id") == f"{host}:{DEFAULT_PORT}":
                hass.config_entries.flow.async_abort(flow["flow_id"])

    hass.services.async_register(DOMAIN, "scan_lldp", _scan_lldp, schema=vol.Schema({}))
    hass.services.async_register(
        DOMAIN,
        "add_neighbor",
        _add_neighbor,
        schema=vol.Schema({vol.Required("host"): cv.string, vol.Optional("name", default=""): cv.string}),
    )
    hass.services.async_register(
        DOMAIN,
        "ignore_neighbor",
        _ignore_neighbor,
        schema=vol.Schema({vol.Required("host"): cv.string, vol.Optional("name", default=""): cv.string}),
    )
    hass.services.async_register(
        DOMAIN, "get_manual_links", _get_manual_links, schema=vol.Schema({}), supports_response=SupportsResponse.ONLY
    )
    hass.services.async_register(
        DOMAIN,
        "add_manual_link",
        _add_manual_link,
        schema=vol.Schema({
            vol.Required("id"): cv.string,
            vol.Required("entity_a"): cv.string,
            vol.Required("entity_b"): cv.string,
            vol.Optional("port_a", default=""): cv.string,
            vol.Optional("port_b", default=""): cv.string,
        }),
        supports_response=SupportsResponse.ONLY,
    )
    hass.services.async_register(
        DOMAIN,
        "remove_manual_link",
        _remove_manual_link,
        schema=vol.Schema({vol.Required("id"): cv.string}),
        supports_response=SupportsResponse.ONLY,
    )
    return True


async def async_setup_entry(hass: HomeAssistant, entry: BackplaneConfigEntry) -> bool:
    """Set up one switch."""
    coordinator = BackplaneCoordinator(hass, entry)
    await coordinator.async_config_entry_first_refresh()
    entry.runtime_data = coordinator
    if coordinator.fmc_routes_enabled or coordinator.meraki_routes_enabled:
        entry.async_on_unload(
            async_track_time_interval(
                hass,
                lambda _now: hass.async_create_task(coordinator.async_refresh_routes()),
                timedelta(seconds=FMC_ROUTE_POLL_INTERVAL),
            )
        )
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_on_unload(entry.add_update_listener(_async_update_listener))
    return True


async def _async_update_listener(hass: HomeAssistant, entry: BackplaneConfigEntry) -> None:
    await hass.config_entries.async_reload(entry.entry_id)


async def async_unload_entry(hass: HomeAssistant, entry: BackplaneConfigEntry) -> bool:
    """Unload a switch."""
    unloaded = await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
    if unloaded:
        entry.runtime_data.client.close()
    return unloaded
