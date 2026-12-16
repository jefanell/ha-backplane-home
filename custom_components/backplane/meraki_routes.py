"""Read MX configured routes through the Meraki Dashboard API."""

from __future__ import annotations

import asyncio
import re
from collections import Counter
from collections.abc import Mapping
from typing import Any
from urllib.parse import quote

from aiohttp import ClientError, ClientSession


class MerakiApiError(Exception):
    """Meraki API request or response error."""


def is_meraki_mx(model: str) -> bool:
    """Recognize MX model strings, including values prefixed with Meraki."""
    return re.search(r"\bMX\d", str(model).upper()) is not None


def credentials_from_entries(hass: Any) -> dict[str, str]:
    """Reuse the API key and tenant selected in Meraki Dashboard integration."""
    for entry in hass.config_entries.async_entries("meraki_dashboard"):
        data = entry.data if isinstance(entry.data, Mapping) else {}
        options = entry.options if isinstance(entry.options, Mapping) else {}
        api_key = next(
            (
                value.strip()
                for source in (data, options)
                for key in ("api_key", "apiKey", "meraki_api_key", "api_token", "token")
                if isinstance((value := source.get(key)), str) and value.strip()
            ),
            "",
        )
        if api_key:
            organization_id = str(
                data.get("organization_id") or entry.unique_id or ""
            ).strip()
            base_url = str(data.get("base_url") or "https://api.meraki.com/api/v1").strip()
            return {
                "api_key": api_key,
                "organization_id": organization_id,
                "base_url": base_url,
            }
    return {}


class MerakiRoutesClient:
    """Read MX live routes and configured VLAN/static-route fallbacks."""

    def __init__(
        self,
        session: ClientSession,
        api_key: str,
        *,
        base_url: str = "https://api.meraki.com/api/v1",
    ) -> None:
        self._session = session
        self._api_key = api_key
        self._base_url = base_url.rstrip("/")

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

    async def _post(self, path: str, payload: dict[str, Any]) -> Any:
        try:
            async with asyncio.timeout(30):
                async with self._session.post(
                    f"{self._base_url}{path}",
                    headers={"Accept": "application/json", "X-Cisco-Meraki-API-Key": self._api_key},
                    json=payload,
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

    async def _device(self, host: str, organization_id: str = "") -> dict[str, Any]:
        if organization_id:
            organizations = [{"id": organization_id}]
        else:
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

    async def _get_live_routes(self, *, device: dict[str, Any]) -> dict[str, Any]:
        """Use Meraki Live Tools to retrieve the device's active route table."""
        serial = str(device.get("serial") or "").strip()
        if not serial:
            raise MerakiApiError("Meraki Dashboard API did not return the MX serial number")
        serial_path = quote(serial, safe="")
        job = await self._post(f"/devices/{serial_path}/liveTools/routingTable", {})
        request_id = str(job.get("routingTableId") or job.get("id") or "") if isinstance(job, dict) else ""
        if not request_id:
            raise MerakiApiError("Meraki live routing-table request returned no job ID")

        result = job
        for attempt in range(6):
            status = str(result.get("status") or "").lower() if isinstance(result, dict) else ""
            if status in {"complete", "completed", "ready"}:
                break
            if status in {"failed", "error"}:
                raise MerakiApiError(str(result.get("error") or "Meraki live routing-table request failed"))
            if attempt == 5:
                raise MerakiApiError("Timed out waiting for the Meraki live routing-table result")
            await asyncio.sleep(5)
            result = await self._get(
                f"/devices/{serial_path}/liveTools/routingTable/{quote(request_id, safe='')}"
            )

        raw_routes = result.get("entries") or result.get("routes") or []
        if not isinstance(raw_routes, list):
            raise MerakiApiError("Meraki live routing-table response is malformed")
        routes: list[dict[str, Any]] = []
        for route in raw_routes:
            if not isinstance(route, dict):
                continue
            destination = route.get("destination")
            if isinstance(destination, dict):
                prefix = destination.get("cidr") or destination.get("subnet") or destination.get("address")
            else:
                prefix = route.get("subnet") or route.get("cidr") or destination
            if not prefix:
                continue
            protocol = str(route.get("type") or route.get("protocol") or "Unknown")
            routes.append({
                "prefix": str(prefix),
                "next_hop": str(route.get("staticGateway") or route.get("nextHop") or ""),
                "protocol": protocol,
                "type": "Local" if protocol.lower().startswith("local") else "Remote",
                "interface": str(route.get("interface") or route.get("name") or ""),
                "metric": route.get("metric"),
                "vrf": str(route.get("vrf") or "default"),
            })
        routes.sort(key=lambda row: (row["vrf"], row["prefix"], row["protocol"]))
        by_protocol = dict(sorted(Counter(route["protocol"] for route in routes).items()))
        by_vrf: dict[str, dict[str, int]] = {}
        for route in routes:
            counts = by_vrf.setdefault(route["vrf"], {})
            counts[route["protocol"]] = counts.get(route["protocol"], 0) + 1
        return {
            "supported": True,
            "source": "Meraki Dashboard API · live routing table",
            "total": len(routes),
            "by_protocol": by_protocol,
            "by_type": dict(sorted(Counter(route["type"] for route in routes).items())),
            "by_vrf": by_vrf,
            "protocol_breakdown": bool(by_protocol),
            "type_breakdown": bool(routes),
            "routes": routes,
            "routes_truncated": False,
            "api_enabled": True,
        }

    async def _get_configured_routes(self, *, device: dict[str, Any]) -> dict[str, Any]:
        """Fallback to configured VLANs and static routes if live tools fail."""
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

    async def get_routes(self, *, host: str, organization_id: str = "") -> dict[str, Any]:
        device = await self._device(host, organization_id)
        try:
            return await self._get_live_routes(device=device)
        except MerakiApiError as err:
            configured = await self._get_configured_routes(device=device)
            configured["live_table_error"] = str(err)
            return configured
