"""Read live FTD route tables through the FMC operational commands API."""

from __future__ import annotations

import asyncio
import ipaddress
import json
import re
from collections import Counter
from typing import Any
from urllib.parse import quote

from aiohttp import BasicAuth, ClientError, ClientSession


class FmcApiError(Exception):
    """FMC API request or response error."""


_ROUTE_CODES = {
    "B": "BGP",
    "C": "Connected",
    "D": "EIGRP",
    "E": "EGP",
    "E1": "OSPF",
    "E2": "OSPF",
    "IA": "OSPF",
    "L": "Local",
    "L1": "IS-IS",
    "L2": "IS-IS",
    "M": "Mobile",
    "N1": "OSPF",
    "N2": "OSPF",
    "O": "OSPF",
    "P": "Static",
    "R": "RIP",
    "S": "Static",
    "U": "Static",
    "i": "IS-IS",
}
_VRF_HEADER = re.compile(r"^\s*(?:Routing\s+Table|VRF)\s*:\s*(.*?)\s*$", re.IGNORECASE)


def parse_show_route(output: str) -> dict[str, Any]:
    """Parse FTD ``show route all`` output into route rows and protocol counts."""
    routes: list[dict[str, Any]] = []
    # FMC's command relay has no pagination. Preserve a visible warning if the
    # device/API emits a pager or truncation marker in the returned text.
    routes_truncated = bool(
        re.search(r"(?:--\s*more\s*--|output\s+truncated|truncated\s+output)", output, re.IGNORECASE)
    )
    output = re.sub(r"--\s*more\s*--", "", output, flags=re.IGNORECASE)
    current_vrf = "global"
    for raw_line in output.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        vrf_header = _VRF_HEADER.match(line)
        if vrf_header:
            current_vrf = vrf_header.group(1) or "global"
            continue

        # FTD route codes are followed by an IPv4 destination and mask.
        # Allow the default-route marker (*) and ECMP/replication (+) beside
        # the code without treating them as a separate protocol.
        match = re.match(
            r"^([A-Za-z][A-Za-z0-9]?)[*+]*\s+(?:(E1|E2|IA|N1|N2)\s+)?(\S+)\s+(\S+)(.*)$",
            line,
        )
        if not match:
            continue
        code, subtype, destination, mask, tail = match.groups()
        code = subtype or code
        try:
            network = ipaddress.ip_network(f"{destination}/{mask}", strict=False)
        except ValueError:
            try:
                network = ipaddress.ip_network(destination, strict=False)
            except ValueError:
                continue
        protocol = _ROUTE_CODES.get(code, "Other")
        next_hop = ""
        interface = ""
        via = re.search(r"\bvia\s+([^,\s]+)(?:,\s*([^,\s]+))?", tail, re.IGNORECASE)
        connected = re.search(r"directly\s+connected,?\s*([^,\s]+)?", tail, re.IGNORECASE)
        if via:
            next_hop = via.group(1)
            interface = via.group(2) or ""
        elif connected:
            interface = connected.group(1) or ""

        metric = None
        metric_match = re.search(r"\[(\d+)/(\d+)\]", tail)
        if metric_match:
            metric = int(metric_match.group(2))

        routes.append(
            {
                "prefix": str(network),
                "next_hop": next_hop,
                "protocol": protocol,
                "interface": interface,
                "metric": metric,
                "vrf": current_vrf,
            }
        )

    routes.sort(key=lambda row: (row["vrf"], row["prefix"], row["protocol"], row["next_hop"]))
    by_protocol = dict(sorted(Counter(route["protocol"] for route in routes).items()))
    by_vrf: dict[str, dict[str, int]] = {}
    for route in routes:
        counts = by_vrf.setdefault(route["vrf"], {})
        counts[route["protocol"]] = counts.get(route["protocol"], 0) + 1
    return {
        "supported": True,
        "source": "FMC REST API · show route all",
        "total": len(routes),
        "by_protocol": by_protocol,
        "by_type": by_protocol,
        "by_vrf": {vrf: dict(sorted(counts.items())) for vrf, counts in sorted(by_vrf.items())},
        "protocol_breakdown": bool(routes),
        "type_breakdown": bool(routes),
        "routes": routes,
        "routes_truncated": routes_truncated,
        "api_enabled": True,
    }


class FmcRoutesClient:
    """Small read-only client for FMC's operational command relay."""

    def __init__(
        self,
        session: ClientSession,
        *,
        base_url: str,
        username: str,
        password: str,
        auth_mode: str = "on_prem",
        domain_id: str = "",
        api_version: str = "7.4.1",
        verify_ssl: bool = True,
    ) -> None:
        self._session = session
        self._base_url = base_url.rstrip("/")
        self._username = username
        self._password = password
        self._auth_mode = auth_mode
        self._configured_domain_id = domain_id.strip()
        self._api_version = api_version
        self._verify_ssl = verify_ssl

    def _api_path(self, path: str) -> str:
        """Add cdFMC's API prefix when using the cloud regional endpoint."""
        if self._auth_mode == "cloud":
            return f"/v1/cdfmc{path}"
        return path

    async def _request(
        self,
        method: str,
        path: str,
        *,
        token: str | None = None,
        params: dict[str, str] | None = None,
    ) -> tuple[dict[str, Any], dict[str, str]]:
        headers = {
            "Accept": (
                "application/json"
                if self._auth_mode == "cloud"
                else f"application/json;version={self._api_version}"
            )
        }
        if token:
            if self._auth_mode == "cloud":
                headers["Authorization"] = f"Bearer {token}"
            else:
                headers["X-auth-access-token"] = token
        try:
            async with asyncio.timeout(30):
                async with self._session.request(
                    method,
                    f"{self._base_url}{path}",
                    headers=headers,
                    params=params,
                    auth=(
                        BasicAuth(self._username, self._password)
                        if not token and self._auth_mode == "on_prem"
                        else None
                    ),
                    ssl=self._verify_ssl,
                ) as response:
                    response_headers = {k.lower(): v for k, v in response.headers.items()}
                    if response.status >= 400:
                        body = (await response.text())[:800]
                        raise FmcApiError(f"FMC returned HTTP {response.status}: {body}")
                    body = await response.text()
                    if not body.strip():
                        payload: dict[str, Any] = {}
                    else:
                        try:
                            payload = json.loads(body)
                        except ValueError as err:
                            raise FmcApiError("FMC returned an invalid JSON response") from err
                    if not isinstance(payload, dict):
                        raise FmcApiError("FMC returned an unexpected response")
                    return payload, response_headers
        except TimeoutError as err:
            raise FmcApiError("Timed out connecting to FMC") from err
        except ClientError as err:
            raise FmcApiError(f"Could not connect to FMC: {err}") from err

    async def _domain_uuid(self, token: str) -> str:
        """Find the FMC Global domain, unless the user pinned another domain."""
        if self._configured_domain_id:
            return self._configured_domain_id
        path = self._api_path("/api/fmc_platform/v1/info/domain")
        payload, _ = await self._request("GET", path, token=token)
        items = payload.get("items", [])
        if not isinstance(items, list):
            raise FmcApiError("FMC domain response is malformed")
        domains = [item for item in items if isinstance(item, dict) and item.get("uuid")]
        global_domains = [item for item in domains if str(item.get("name", "")).lower() == "global"]
        selected = global_domains[0] if len(global_domains) == 1 else domains[0] if len(domains) == 1 else None
        if selected is None:
            raise FmcApiError(
                "Could not select an FMC domain; enter its UUID in Backplane options"
            )
        return str(selected["uuid"])

    async def _token(self) -> tuple[str, str]:
        if self._auth_mode == "cloud":
            if not self._password:
                raise FmcApiError("Enter the Security Cloud Control API token in Backplane options")
            return self._password, await self._domain_uuid(self._password)
        _, headers = await self._request(
            "POST", "/api/fmc_platform/v1/auth/generatetoken"
        )
        token = headers.get("x-auth-access-token")
        domain_uuid = headers.get("domain_uuid")
        if not token or not domain_uuid:
            raise FmcApiError("FMC authentication did not return an access token and domain")
        return token, domain_uuid

    @staticmethod
    def _device_value(device: dict[str, Any], keys: tuple[str, ...]) -> set[str]:
        return {
            str(device[key]).strip().lower()
            for key in keys
            if device.get(key) and str(device[key]).strip()
        }

    async def _device_id(
        self,
        token: str,
        domain_uuid: str,
        host: str,
        name: str | list[str],
        manual_id: str = "",
    ) -> str:
        if manual_id:
            return manual_id
        path = self._api_path(
            f"/api/fmc_config/v1/domain/{quote(domain_uuid, safe='')}/devices/devicerecords"
        )
        payload, _ = await self._request(
            "GET", path, token=token, params={"offset": "0", "limit": "1000"}
        )
        items = payload.get("items", [])
        if not isinstance(items, list):
            raise FmcApiError("FMC device inventory response is malformed")
        devices = [item for item in items if isinstance(item, dict) and item.get("id")]
        # Prefer the management address match, then try the HA entry title and
        # SNMP name one at a time. Combining all these keys can accidentally
        # make an otherwise unique address match ambiguous.
        host_key = host.strip().lower()
        address_keys = ("managementIp", "managementIP", "managementIpAddress", "ipAddress", "address")
        matches = [item for item in devices if host_key in self._device_value(item, address_keys)]
        if len(matches) > 1:
            raise FmcApiError(
                f"Multiple FMC devices match management address {host}; set this firewall's FMC device ID in Backplane options"
            )
        if not matches:
            aliases = [name] if isinstance(name, str) else name
            name_keys = ("hostName", "hostname", "name")
            for alias in aliases:
                alias_key = alias.strip().lower() if alias else ""
                if not alias_key:
                    continue
                matches = [item for item in devices if alias_key in self._device_value(item, name_keys)]
                if len(matches) == 1:
                    break
                if len(matches) > 1:
                    continue
        if len(matches) != 1:
            candidates = ", ".join(
                f"{item.get('name') or item.get('hostName') or '?'} [{item.get('id')}]"
                for item in devices[:12]
            )
            detail = f" FMC records: {candidates}." if candidates else ""
            raise FmcApiError(
                "Could not uniquely match this firewall in FMC by management address/name; "
                f"set its FMC device ID in Backplane options.{detail}"
            )
        device_id = matches[0].get("id")
        if not device_id:
            raise FmcApiError("FMC device inventory omitted the firewall ID")
        return str(device_id)

    async def get_routes(
        self,
        *,
        host: str,
        name: str | list[str],
        device_id: str = "",
        domain_id: str = "",
    ) -> dict[str, Any]:
        if domain_id and not self._configured_domain_id:
            self._configured_domain_id = domain_id
        token, domain_uuid = await self._token()
        ftd_id = await self._device_id(token, domain_uuid, host, name, device_id)
        path = self._api_path(
            f"/api/fmc_config/v1/domain/{quote(domain_uuid, safe='')}/devices/"
            f"devicerecords/{quote(ftd_id, safe='')}/operational/commands"
        )
        argument_parameter = "parameters" if self._auth_mode == "cloud" else "parameter"
        payload, _ = await self._request(
            "GET",
            path,
            token=token,
            # The on-prem FMC API calls this `parameter`; cdFMC's API schema
            # uses `parameters`. FTD interprets `all` as all active VRFs.
            params={"command": "show route", argument_parameter: "all"},
        )
        items = payload.get("items", [])
        if not isinstance(items, list) or not items:
            raise FmcApiError("FMC did not return output for `show route all`")
        output = "\n".join(
            str(item.get("commandOutput") or item.get("output") or "")
            for item in items
            if isinstance(item, dict)
        )
        if not output.strip():
            raise FmcApiError("FMC returned an empty `show route all` result")
        result = parse_show_route(output)
        # FMC knows the physical interface name (Ethernet1/x) and its
        # configured interface nameif (ifname). FTD's SNMP agent often
        # reports only the latter, so pass this map to the faceplate for
        # correct per-port link/activity indicators.
        interfaces_path = self._api_path(
            f"/api/fmc_config/v1/domain/{quote(domain_uuid, safe='')}/devices/"
            f"devicerecords/{quote(ftd_id, safe='')}/physicalinterfaces"
        )
        try:
            interface_payload, _ = await self._request(
                "GET",
                interfaces_path,
                token=token,
                params={"offset": "0", "limit": "100", "expanded": "true"},
            )
            interface_items = interface_payload.get("items", [])
            port_map: dict[str, str] = {}
            if isinstance(interface_items, list):
                for interface in interface_items:
                    if not isinstance(interface, dict):
                        continue
                    hardware_name = str(interface.get("name") or "")
                    logical_name = str(interface.get("ifname") or "").strip()
                    physical_match = re.fullmatch(r"Ethernet1/(\d+)", hardware_name, re.IGNORECASE)
                    if physical_match and logical_name:
                        port_map[physical_match.group(1)] = logical_name
            result["physical_port_map"] = port_map
        except FmcApiError:
            # Interface mapping is supplemental. A transient/unsupported
            # endpoint must not make working route data disappear.
            result["physical_port_map"] = {}
        return result
