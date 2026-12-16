"""Config flow for Backplane (SNMP v2c / v3, reconfigure, options)."""

from __future__ import annotations

import re
from typing import Any

import voluptuous as vol

from homeassistant.config_entries import ConfigFlow, ConfigFlowResult, OptionsFlow
from homeassistant.const import CONF_HOST, CONF_NAME, CONF_PORT
from homeassistant.core import callback
from homeassistant.helpers.selector import (
    SelectSelector,
    SelectSelectorConfig,
    SelectSelectorMode,
    TextSelector,
    TextSelectorConfig,
    TextSelectorType,
)

from .const import (
    CONF_AUTH_PASSWORD,
    CONF_AUTH_PROTOCOL,
    CONF_COMMUNITY,
    CONF_FMC_AUTH_MODE,
    CONF_FMC_API_VERSION,
    CONF_FMC_DEVICE_ID,
    CONF_FMC_DOMAIN_ID,
    CONF_FMC_HOST,
    CONF_FMC_PASSWORD,
    CONF_FMC_USERNAME,
    CONF_FMC_VERIFY_SSL,
    CONF_NEW_DEVICE_EVENTS,
    CONF_PORT_EVENTS,
    CONF_SUGGEST_NEIGHBOURS,
    CONF_PORT_FILTER,
    CONF_PRIV_PASSWORD,
    CONF_PRIV_PROTOCOL,
    CONF_SCAN_INTERVAL,
    CONF_SNMP_VERSION,
    CONF_V3_USER,
    DEFAULT_COMMUNITY,
    DEFAULT_PORT,
    DEFAULT_SCAN_INTERVAL,
    DOMAIN,
    MAX_SCAN_INTERVAL,
    MIN_SCAN_INTERVAL,
    SYS_DESCR,
    SYS_NAME,
)
from .snmp import SnmpClient, SnmpError, SnmpTimeout
from .usm import SnmpAuthError, V3Params

_PASSWORD = TextSelector(TextSelectorConfig(type=TextSelectorType.PASSWORD))


def build_client(data: dict[str, Any], timeout: float = 3.0, retries: int = 2) -> SnmpClient:
    """Create an SNMP client from config entry data."""
    host = data[CONF_HOST]
    port = int(data.get(CONF_PORT, DEFAULT_PORT))
    if data.get(CONF_SNMP_VERSION, "v2c") == "v3":
        priv = data.get(CONF_PRIV_PROTOCOL, "aes")
        v3 = V3Params(
            user=data[CONF_V3_USER],
            auth_protocol=data.get(CONF_AUTH_PROTOCOL, "sha"),
            auth_password=data.get(CONF_AUTH_PASSWORD, ""),
            priv_protocol=None if priv == "none" else priv,
            priv_password=data.get(CONF_PRIV_PASSWORD, ""),
        )
        return SnmpClient(host, "", port, timeout=timeout, retries=retries, v3=v3)
    return SnmpClient(
        host, data.get(CONF_COMMUNITY, DEFAULT_COMMUNITY), port, timeout=timeout, retries=retries
    )


async def _probe(data: dict[str, Any]) -> dict[str, str]:
    client = build_client(data, timeout=4.0, retries=1)
    try:
        values = await client.get([SYS_DESCR, SYS_NAME])
    except SnmpTimeout as err:
        usm = getattr(client, "_usm", None)
        if usm is not None and usm.discovered:
            # the agent answered engine discovery but ignores our authenticated
            # requests: almost always a wrong user, protocol or password
            raise SnmpAuthError("no answer to authenticated request") from err
        raise
    finally:
        client.close()
    if SYS_DESCR not in values:
        raise SnmpError("sysDescr not readable")

    def text(raw: object) -> str:
        if isinstance(raw, bytes):
            return raw.decode("utf-8", errors="replace").strip()
        return str(raw or "").strip()

    return {"descr": text(values.get(SYS_DESCR)), "name": text(values.get(SYS_NAME))}


def _schema(defaults: dict[str, Any], include_name: bool) -> vol.Schema:
    fields: dict[Any, Any] = {
        vol.Required(CONF_HOST, default=defaults.get(CONF_HOST, "")): str,
        vol.Required(CONF_PORT, default=defaults.get(CONF_PORT, DEFAULT_PORT)): vol.All(
            vol.Coerce(int), vol.Range(min=1, max=65535)
        ),
        vol.Required(CONF_SNMP_VERSION, default=defaults.get(CONF_SNMP_VERSION, "v2c")): SelectSelector(
            SelectSelectorConfig(
                options=["v2c", "v3"], mode=SelectSelectorMode.LIST, translation_key="snmp_version"
            )
        ),
        vol.Optional(CONF_COMMUNITY, default=defaults.get(CONF_COMMUNITY, DEFAULT_COMMUNITY)): str,
        vol.Optional(CONF_V3_USER, default=defaults.get(CONF_V3_USER, "")): str,
        vol.Optional(CONF_AUTH_PROTOCOL, default=defaults.get(CONF_AUTH_PROTOCOL, "sha")): SelectSelector(
            SelectSelectorConfig(
                options=["md5", "sha", "sha256"],
                mode=SelectSelectorMode.DROPDOWN,
                translation_key="auth_protocol",
            )
        ),
        vol.Optional(CONF_AUTH_PASSWORD, default=defaults.get(CONF_AUTH_PASSWORD, "")): _PASSWORD,
        vol.Optional(CONF_PRIV_PROTOCOL, default=defaults.get(CONF_PRIV_PROTOCOL, "aes")): SelectSelector(
            SelectSelectorConfig(
                options=["none", "aes", "des"],
                mode=SelectSelectorMode.DROPDOWN,
                translation_key="priv_protocol",
            )
        ),
        vol.Optional(CONF_PRIV_PASSWORD, default=defaults.get(CONF_PRIV_PASSWORD, "")): _PASSWORD,
    }
    if include_name:
        fields[vol.Optional(CONF_NAME, default=defaults.get(CONF_NAME, ""))] = str
    return vol.Schema(fields)


def _clean(user_input: dict[str, Any]) -> tuple[dict[str, Any], dict[str, str]]:
    """Validate and normalise the form; return (data, errors)."""
    errors: dict[str, str] = {}
    data: dict[str, Any] = {
        CONF_HOST: user_input[CONF_HOST].strip(),
        CONF_PORT: int(user_input[CONF_PORT]),
        CONF_SNMP_VERSION: user_input.get(CONF_SNMP_VERSION, "v2c"),
    }
    if data[CONF_SNMP_VERSION] == "v3":
        user = (user_input.get(CONF_V3_USER) or "").strip()
        auth_pw = user_input.get(CONF_AUTH_PASSWORD) or ""
        priv = user_input.get(CONF_PRIV_PROTOCOL, "aes")
        priv_pw = user_input.get(CONF_PRIV_PASSWORD) or ""
        if not user:
            errors[CONF_V3_USER] = "required"
        if len(auth_pw) < 8:
            errors[CONF_AUTH_PASSWORD] = "password_too_short"
        if priv != "none" and len(priv_pw or auth_pw) < 8:
            errors[CONF_PRIV_PASSWORD] = "password_too_short"
        data.update(
            {
                CONF_V3_USER: user,
                CONF_AUTH_PROTOCOL: user_input.get(CONF_AUTH_PROTOCOL, "sha"),
                CONF_AUTH_PASSWORD: auth_pw,
                CONF_PRIV_PROTOCOL: priv,
                CONF_PRIV_PASSWORD: priv_pw,
            }
        )
    else:
        community = (user_input.get(CONF_COMMUNITY) or "").strip()
        if not community:
            errors[CONF_COMMUNITY] = "required"
        data[CONF_COMMUNITY] = community
    return data, errors


async def _validate(data: dict[str, Any]) -> tuple[dict[str, str] | None, dict[str, str]]:
    try:
        return await _probe(data), {}
    except SnmpAuthError:
        return None, {"base": "invalid_auth"}
    except (SnmpTimeout, SnmpError, OSError):
        return None, {"base": "cannot_connect"}


class BackplaneConfigFlow(ConfigFlow, domain=DOMAIN):
    """Add a switch."""

    VERSION = 1

    async def async_step_user(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            data, errors = _clean(user_input)
            if not errors:
                await self.async_set_unique_id(f"{data[CONF_HOST]}:{data[CONF_PORT]}")
                self._abort_if_unique_id_configured()
                info, errors = await _validate(data)
                if info is not None:
                    title = (user_input.get(CONF_NAME) or "").strip() or info["name"] or data[CONF_HOST]
                    return self.async_create_entry(
                        title=title, data=data, options={CONF_SCAN_INTERVAL: DEFAULT_SCAN_INTERVAL}
                    )
        return self.async_show_form(
            step_id="user", data_schema=_schema(user_input or {}, True), errors=errors
        )

    async def async_step_reconfigure(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        entry = self._get_reconfigure_entry()
        errors: dict[str, str] = {}
        if user_input is not None:
            data, errors = _clean(user_input)
            if not errors:
                new_id = f"{data[CONF_HOST]}:{data[CONF_PORT]}"
                if new_id != entry.unique_id:
                    await self.async_set_unique_id(new_id)
                    self._abort_if_unique_id_configured()
                info, errors = await _validate(data)
                if info is not None:
                    return self.async_update_reload_and_abort(entry, unique_id=new_id, data=data)
        return self.async_show_form(
            step_id="reconfigure",
            data_schema=_schema(user_input or dict(entry.data), False),
            errors=errors,
        )

    # ------------------------------------------------ LLDP discovery

    async def async_step_integration_discovery(
        self, discovery_info: dict[str, Any]
    ) -> ConfigFlowResult:
        """A configured switch saw this device as an LLDP neighbour."""
        host = discovery_info[CONF_HOST]
        await self.async_set_unique_id(f"{host}:{DEFAULT_PORT}")
        self._abort_if_unique_id_configured()
        name = discovery_info.get(CONF_NAME) or host
        source = self.hass.config_entries.async_get_entry(discovery_info.get("source_entry", ""))
        data = dict(source.data) if source is not None else {}
        data.update({CONF_HOST: host, CONF_PORT: DEFAULT_PORT})
        self._discovered = {"name": name, "via": source.title if source else "", "data": data}
        self.context["title_placeholders"] = {"name": name}
        return await self.async_step_discovery_confirm()

    async def async_step_discovery_confirm(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Try the neighbour's credentials; ask only if they do not work."""
        found = self._discovered
        errors: dict[str, str] = {}
        if user_input is not None:
            info, errors = await _validate(found["data"])
            if info is not None:
                return self.async_create_entry(
                    title=info["name"] or found["name"],
                    data=found["data"],
                    options={CONF_SCAN_INTERVAL: DEFAULT_SCAN_INTERVAL},
                )
            return await self.async_step_discovery_credentials()
        return self.async_show_form(
            step_id="discovery_confirm",
            description_placeholders={
                "name": found["name"],
                "host": found["data"][CONF_HOST],
                "via": found["via"],
            },
            errors=errors,
        )

    async def async_step_discovery_credentials(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """The copied credentials did not work - enter them for this device."""
        found = self._discovered
        errors: dict[str, str] = {}
        if user_input is not None:
            data, errors = _clean({**user_input, CONF_HOST: found["data"][CONF_HOST]})
            if not errors:
                info, errors = await _validate(data)
                if info is not None:
                    return self.async_create_entry(
                        title=info["name"] or found["name"],
                        data=data,
                        options={CONF_SCAN_INTERVAL: DEFAULT_SCAN_INTERVAL},
                    )
        defaults = {
            CONF_HOST: found["data"][CONF_HOST],
            CONF_PORT: found["data"].get(CONF_PORT, DEFAULT_PORT),
            CONF_SNMP_VERSION: found["data"].get(CONF_SNMP_VERSION, "v2c"),
            CONF_V3_USER: found["data"].get(CONF_V3_USER, ""),
            CONF_AUTH_PROTOCOL: found["data"].get(CONF_AUTH_PROTOCOL, "sha"),
            CONF_PRIV_PROTOCOL: found["data"].get(CONF_PRIV_PROTOCOL, "aes"),
        }
        return self.async_show_form(
            step_id="discovery_credentials",
            data_schema=_schema(user_input or defaults, False),
            description_placeholders={"name": found["name"]},
            errors=errors,
        )

    @staticmethod
    @callback
    def async_get_options_flow(config_entry) -> OptionsFlow:
        return BackplaneOptionsFlow()


class BackplaneOptionsFlow(OptionsFlow):
    """Polling, display, and optional FMC route-query settings."""

    async def async_step_init(self, user_input: dict[str, Any] | None = None) -> ConfigFlowResult:
        errors: dict[str, str] = {}
        if user_input is not None:
            pattern = (user_input.get(CONF_PORT_FILTER) or "").strip()
            try:
                if pattern:
                    re.compile(pattern)
            except re.error:
                errors[CONF_PORT_FILTER] = "invalid_regex"
            else:
                options = dict(self.config_entry.options)
                fmc_host = (user_input.get(CONF_FMC_HOST) or "").strip().rstrip("/")
                if fmc_host:
                    if "://" not in fmc_host:
                        fmc_host = f"https://{fmc_host}"
                    auth_mode = user_input.get(
                        CONF_FMC_AUTH_MODE,
                        "on_prem" if options.get(CONF_FMC_USERNAME) else "cloud",
                    )
                    username = (user_input.get(CONF_FMC_USERNAME) or "").strip()
                    password = user_input.get(CONF_FMC_PASSWORD) or options.get(CONF_FMC_PASSWORD, "")
                    api_version = (user_input.get(CONF_FMC_API_VERSION) or "7.4.1").strip()
                    if auth_mode == "on_prem" and not username:
                        errors[CONF_FMC_USERNAME] = "required"
                    if not password:
                        errors[CONF_FMC_PASSWORD] = "required"
                    if auth_mode == "on_prem" and not re.fullmatch(r"\d+\.\d+(?:\.\d+)?", api_version):
                        errors[CONF_FMC_API_VERSION] = "invalid_version"
                    if not errors:
                        options.update(
                            {
                                CONF_FMC_HOST: fmc_host,
                                CONF_FMC_AUTH_MODE: auth_mode,
                                CONF_FMC_USERNAME: username,
                                CONF_FMC_PASSWORD: password,
                                CONF_FMC_DEVICE_ID: (user_input.get(CONF_FMC_DEVICE_ID) or "").strip(),
                                CONF_FMC_DOMAIN_ID: (user_input.get(CONF_FMC_DOMAIN_ID) or "").strip(),
                                CONF_FMC_API_VERSION: api_version,
                                CONF_FMC_VERIFY_SSL: bool(user_input.get(CONF_FMC_VERIFY_SSL, True)),
                            }
                        )
                else:
                    for key in (
                        CONF_FMC_HOST,
                        CONF_FMC_AUTH_MODE,
                        CONF_FMC_USERNAME,
                        CONF_FMC_PASSWORD,
                        CONF_FMC_DEVICE_ID,
                        CONF_FMC_DOMAIN_ID,
                        CONF_FMC_API_VERSION,
                        CONF_FMC_VERIFY_SSL,
                    ):
                        options.pop(key, None)
                if not errors:
                    options.update(
                        {
                            CONF_SCAN_INTERVAL: int(user_input[CONF_SCAN_INTERVAL]),
                            CONF_PORT_FILTER: pattern,
                            CONF_PORT_EVENTS: bool(user_input.get(CONF_PORT_EVENTS, True)),
                            CONF_NEW_DEVICE_EVENTS: bool(user_input.get(CONF_NEW_DEVICE_EVENTS, True)),
                            CONF_SUGGEST_NEIGHBOURS: bool(user_input.get(CONF_SUGGEST_NEIGHBOURS, True)),
                        }
                    )
                    return self.async_create_entry(data=options)
        options = self.config_entry.options
        schema = vol.Schema(
            {
                vol.Required(
                    CONF_SCAN_INTERVAL, default=options.get(CONF_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL)
                ): vol.All(vol.Coerce(int), vol.Range(min=MIN_SCAN_INTERVAL, max=MAX_SCAN_INTERVAL)),
                vol.Optional(CONF_PORT_FILTER, default=options.get(CONF_PORT_FILTER, "")): str,
                vol.Optional(CONF_PORT_EVENTS, default=options.get(CONF_PORT_EVENTS, True)): bool,
                vol.Optional(
                    CONF_NEW_DEVICE_EVENTS, default=options.get(CONF_NEW_DEVICE_EVENTS, True)
                ): bool,
                vol.Optional(
                    CONF_SUGGEST_NEIGHBOURS, default=options.get(CONF_SUGGEST_NEIGHBOURS, True)
                ): bool,
                vol.Optional(
                    CONF_FMC_AUTH_MODE,
                    default=options.get(
                        CONF_FMC_AUTH_MODE,
                        "on_prem" if options.get(CONF_FMC_USERNAME) else "cloud",
                    ),
                ): SelectSelector(
                    SelectSelectorConfig(
                        options=[
                            {"value": "cloud", "label": "Cloud Delivered FMC / Security Cloud Control"},
                            {"value": "on_prem", "label": "On-premises FMC"},
                        ],
                        mode=SelectSelectorMode.DROPDOWN,
                    )
                ),
                vol.Optional(CONF_FMC_HOST, default=options.get(CONF_FMC_HOST, "")): str,
                vol.Optional(CONF_FMC_USERNAME, default=options.get(CONF_FMC_USERNAME, "")): str,
                vol.Optional(CONF_FMC_PASSWORD): _PASSWORD,
                vol.Optional(CONF_FMC_DEVICE_ID, default=options.get(CONF_FMC_DEVICE_ID, "")): str,
                vol.Optional(CONF_FMC_DOMAIN_ID, default=options.get(CONF_FMC_DOMAIN_ID, "")): str,
                vol.Optional(CONF_FMC_API_VERSION, default=options.get(CONF_FMC_API_VERSION, "7.4.1")): str,
                vol.Optional(CONF_FMC_VERIFY_SSL, default=options.get(CONF_FMC_VERIFY_SSL, True)): bool,
            }
        )
        return self.async_show_form(step_id="init", data_schema=schema, errors=errors)
