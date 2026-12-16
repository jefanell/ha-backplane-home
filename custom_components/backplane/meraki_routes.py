"""Read MX configured routes through the Meraki Dashboard API."""

from __future__ import annotations

import asyncio
from collections.abc import Mapping
from collections import Counter
from typing import Any
from urllib.parse import quote

from aiohttp import ClientError, ClientSession


class MerakiApiError(Exception):
    """Meraki API request or response error."""


def api_key_from_entries(hass: Any) -> str:
    """Reuse an API key already saved by the Meraki Dashboard integration."""
    for entry in hass.config_entries.async_entries("meraki_dashboard"):
        for source in (entry.data, entry.options):
            for key in ("api_key", "apiKey", "meraki_api_key", "api_token", "token"):
                # Home Assistant exposes config-entry data as an immutable
                # MappingProxyType, not necessarily a plain dict.
                value = source.get(key) if isinstance(source, Mapping) else None
                if isinstance(value, str) and value.strip():
                    return value.strip()
    return ""


class MerakiRoutesClient:
    """Small read-only client for MX VLAN and static-route configuration."""

    def __init__(self, session: ClientSession, api_key: str) -> None:
        self._session = session
        self._api_key = api_key
        self._base_url = "https://api.meraki.com/api/v1"

    async def _get(self, path: str) -> Any:
        try:
            async with asyncio.timeout(30):
                async with self._session.get(
                    f"{self._base_url}{path}",
                    headers={"Accept": "application/json", "X-Cisco-Meraki-API-Key": self._api_key},
                ) as response:
                    if response.status >= 400:
                        body = (await response.text())[:500]
                        raise MerakiApiError(f"Meraki API returned HTTP {response.status}: {body}")
                    try:
                        return await response.json()
                    except (ValueError, TypeError) as err:
                        raise MerakiApiError("Meraki API returned invalid JSON") from err
        except TimeoutError as err:
            raise MerakiApiError("Timed out connecting to the Meraki Dashboard API") from err
        except ClientError as err:
            raise MerakiApiError(f"Could not connect to the Meraki Dashboard API: {err}") from err

    async def _device(self, host: str) -> dict[str, Any]:
        organizations = await self._get("/organizations")
        if not isinstance(organizations, list):
            raise MerakiApiError("Meraki organizations response is malformed")
        matches: list[dict[str, Any]] = []
        for organization in organizations:
            org_id = str(organization.get("id") or "") if isinstance(organization, dict) else ""
            if not org_id:
                continue
            devices = await self._get(f"/organizations/{quote(org_id, safe='')}/devices?perPage=1000")
            if isinstance(devices, list):
                matches.extend(
                    device for device in devices
                    if isinstance(device, dict)
                    and str(device.get("managementIp") or "").strip() == host
                    and str(device.get("model") or "").upper().startswith("MX")
                )
        if len(matches) != 1:
            raise MerakiApiError(
                f"Could not uniquely match Meraki MX at {host} to a Dashboard API device"
            )
        return matches[0]

    async def get_routes(self, *, host: str) -> dict[str, Any]:
        device = await self._device(host)
        network_id = str(device.get("networkId") or "")
        if not network_id:
            raise MerakiApiError("Meraki MX is not assigned to a network")
        routes: list[dict[str, Any]] = []
        try:
            vlans = await self._get(f"/networks/{quote(network_id, safe='')}/appliance/vlans")
            if isinstance(vlans, list):
                for vlan in vlans:
                    if not isinstance(vlan, dict) or not vlan.get("subnet"):
                        continue
                    routes.append({
                        "prefix": str(vlan["subnet"]),
                        "next_hop": "",
                        "protocol": "Connected",
                        "type": "Local",
                        "interface": str(vlan.get("name") or vlan.get("id") or "VLAN"),
                        "metric": None,
                        "vrf": "default",
                    })
        except MerakiApiError as err:
            # Single-LAN MX networks do not expose the VLAN collection.
            if "HTTP 404" not in str(err) and "HTTP 400" not in str(err):
                raise
        static_routes = await self._get(f"/networks/{quote(network_id, safe='')}/appliance/staticRoutes")
        if isinstance(static_routes, list):
            for route in static_routes:
                if not isinstance(route, dict) or route.get("enabled") is False or not route.get("subnet"):
                    continue
                routes.append({
                    "prefix": str(route["subnet"]),
                    "next_hop": str(route.get("gatewayIp") or ""),
                    "protocol": "Static",
                    "type": "Remote",
                    "interface": str(route.get("name") or "Static route"),
                    "metric": None,
                    "vrf": "default",
                })
        routes.sort(key=lambda row: (row["vrf"], row["prefix"], row["protocol"]))
        by_protocol = dict(sorted(Counter(route["protocol"] for route in routes).items()))
        return {
            "supported": True,
            "source": "Meraki Dashboard API · VLANs and configured static routes",
            "total": len(routes),
            "by_protocol": by_protocol,
            "by_type": dict(sorted(Counter(route["type"] for route in routes).items())),
            "by_vrf": {"default": by_protocol},
            "protocol_breakdown": bool(by_protocol),
            "type_breakdown": bool(routes),
            "routes": routes,
            "routes_truncated": False,
            "api_enabled": True,
        }
