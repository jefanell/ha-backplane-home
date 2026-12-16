"""Data coordinator for Backplane: discovery + fast polling of one switch."""

from __future__ import annotations

import asyncio
import ipaddress
import logging
import re
import time
from collections import deque
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.const import CONF_HOST, CONF_PORT
from homeassistant.core import HomeAssistant
from homeassistant.config_entries import SOURCE_INTEGRATION_DISCOVERY
from homeassistant.const import CONF_NAME
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers import discovery_flow
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
from homeassistant.helpers.update_coordinator import DataUpdateCoordinator, UpdateFailed

from .const import (
    AUTO_EXCLUDE,
    CDP_CACHE_DEVICE_ID,
    CDP_CACHE_DEVICE_PORT,
    CDP_CACHE_DEVICE_PLATFORM,
    CDP_CACHE_DEVICE_CAPS,
    CDP_CACHE_DEVICE_ADDRESS,
    CDP_CACHE_DEVICE_ADDRESS_TYPE,
    CONF_NEW_DEVICE_EVENTS,
    CONF_FMC_AUTH_MODE,
    CONF_FMC_API_VERSION,
    CONF_FMC_DEVICE_ID,
    CONF_FMC_DOMAIN_ID,
    CONF_FMC_HOST,
    CONF_FMC_PASSWORD,
    CONF_FMC_USERNAME,
    CONF_FMC_VERIFY_SSL,
    CONF_PORT_EVENTS,
    CONF_SUGGEST_NEIGHBOURS,
    DOT1D_BASE_PORT_IFINDEX,
    DOT1D_TP_FDB_PORT,
    DOT1Q_TP_FDB_PORT,
    EVENT_NEW_DEVICE,
    EVENT_PORT,
    FDB_INTERVAL,
    IP_NET_TO_MEDIA_PHYS,
    MAX_MACS_PER_PORT,
    NS_EXTEND_OUT_LINE,
    PORTS_EXTEND_NAME,
    VIRTUAL_PORT_BASE,
    NEIGHBOUR_PROBE_TTL,
    CONF_PORT_FILTER,
    CONF_SCAN_INTERVAL,
    DEFAULT_PORT,
    DEFAULT_SCAN_INTERVAL,
    DISCOVERY_INTERVAL,
    FMC_ROUTE_POLL_INTERVAL,
    DOT3_DUPLEX,
    DOT3_FCS_ERRORS,
    DOMAIN,
    DOT1Q_PVID,
    DOT1Q_VLAN_CUR_EGRESS,
    DOT1Q_VLAN_CUR_UNTAGGED,
    DOT1Q_VLAN_STATIC_EGRESS,
    DOT1Q_VLAN_STATIC_UNTAGGED,
    DOT1Q_VLAN_NAME,
    HR_PROCESSOR_LOAD,
    HR_SYSTEM_UPTIME,
    PETH_PORT_ADMIN,
    POE_RESTART_OFF_SECONDS,
    STP_TIME_SINCE_TC,
    STP_TOP_CHANGES,
    HP_CPU,
    HP_ENTERPRISE,
    HP_POE_PORT_POWER_MW,
    HP_SENSOR_DESCR,
    HP_SENSOR_STATES,
    HP_SENSOR_STATUS,
    IF_ADMIN_STATUS,
    IF_ALIAS,
    IF_HC_IN_BCAST,
    IF_HC_IN_OCTETS,
    IF_HC_OUT_OCTETS,
    IF_HIGH_SPEED,
    IF_IN_ERRORS,
    IF_LAST_CHANGE,
    IF_NAME,
    IF_OPER_STATUS,
    IF_OUT_ERRORS,
    IF_STACK_STATUS,
    IF_TYPE,
    IP_CIDR_ROUTE_PROTO,
    IP_CIDR_ROUTE_TYPE,
    IP_CIDR_ROUTE_DEST,
    IP_CIDR_ROUTE_MASK,
    IP_CIDR_ROUTE_NEXTHOP,
    IP_CIDR_ROUTE_IFINDEX,
    IP_CIDR_ROUTE_METRIC1,
    INET_CIDR_ROUTE_DEST_TYPE,
    INET_CIDR_ROUTE_DEST,
    INET_CIDR_ROUTE_PREFIX,
    INET_CIDR_ROUTE_NEXTHOP_TYPE,
    INET_CIDR_ROUTE_NEXTHOP,
    INET_CIDR_ROUTE_IFINDEX,
    INET_CIDR_ROUTE_METRIC1,
    INET_CIDR_ROUTE_NUMBER,
    INET_CIDR_ROUTE_PROTO,
    INET_CIDR_ROUTE_TYPE,
    IFTYPE_ETHERNET,
    IFTYPE_LAG,
    IFTYPE_TUNNEL,
    HP_XCVR_RX_POWER,
    HP_XCVR_TEMP,
    HP_XCVR_TX_POWER,
    HP_XCVR_TYPE,
    LLDP_LOC_PORT_ID,
    LLDP_REM_CAP_ENABLED,
    LLDP_REM_MAN_ADDR_IF,
    LLDP_REM_PORT_DESC,
    LLDP_REM_CHASSIS_ID,
    LLDP_REM_CHASSIS_SUBTYPE,
    LLDP_REM_PORT_ID,
    ENT_CLASS_MODULE,
    ENT_PHYS_CLASS,
    ENT_PHYS_DESCR,
    LLDP_REM_SYS_DESC,
    LLDP_REM_SYS_NAME,
    MIKROTIK_OPTICAL,
    PETH_DETECTION_STATES,
    PETH_MAIN_CONSUMPTION,
    PETH_MAIN_POWER,
    PETH_MAIN_STATUS,
    PETH_PORT_DETECTION,
    SYS_DESCR,
    SYS_LOCATION,
    SYS_NAME,
    SYS_OBJECT_ID,
    SYS_UPTIME,
)
from .config_flow import build_client
from .health import evaluate
from .fmc_routes import FmcApiError, FmcRoutesClient
from .meraki_routes import (
    MerakiApiError,
    MerakiRoutesClient,
    credentials_from_entries,
    is_meraki_mx,
)
from .mibs import (
    MikrotikOptic,
    ent_physical_model,
    cdp_ipv4,
    cdp_is_switch,
    lldp_chassis_name,
    module_port_layout,
    lldp_ipv4,
    lldp_is_switch,
    lldp_suggestable,
    extend_oid,
    mikrotik_optics,
    parse_port_lines,
    uptime_seconds,
    vlan_membership,
    xcvr_value,
)
from .reach import Reachability, find_new_macs, remember_macs
from .snmp import Oid, SnmpClient, SnmpError, SnmpTimeout
from .vendors import detect_vendor

_LOGGER = logging.getLogger(__name__)


def _neighbor_identity(value: str) -> str:
    """Normalize advertised names so one switch's SVIs collapse to one identity."""
    name = value.strip().lower().rstrip(".")
    if not name or re.fullmatch(r"\d{1,3}(?:\.\d{1,3}){3}", name):
        return ""
    return name.split(".", 1)[0]

# Small vendor table (IEEE OUI) for devices Home Assistant does not know
_OUI = {
    "00:08:9b": "QNAP",
    "24:5e:be": "QNAP",
    "00:11:32": "Synology",
    "90:09:d0": "Synology",
    "bc:24:11": "Proxmox VM",
    "52:54:00": "QEMU/KVM VM",
    "9c:c7:a6": "AVM",
    "34:31:c4": "AVM",
    "c0:25:06": "AVM",
    "00:c0:b7": "APC",
    "00:03:c5": "Mobotix",
    "68:54:fd": "Amazon",
    "b8:27:eb": "Raspberry Pi",
    "dc:a6:32": "Raspberry Pi",
    "e4:5f:01": "Raspberry Pi",
    "d8:3a:dd": "Raspberry Pi",
    "00:0c:29": "VMware VM",
    "00:50:56": "VMware VM",
}


def _vendor(mac: str) -> str | None:
    vendor = _OUI.get(mac[:8])
    if vendor:
        return vendor
    if int(mac[:2], 16) & 0x02:
        return "random / virtual"
    return None


_LAG_NAME = re.compile(r"^(trk|dyn|po|port-channel|lag|bond|ae)\d+", re.IGNORECASE)
_VPN_TUNNEL_NAME = re.compile(
    r"(?:^|[^a-z0-9])(?:vti|tunnel)\d*(?=$|[^a-z0-9])", re.IGNORECASE
)
_LOOPBACK_NAME = re.compile(r"^(?:loopback|lo)\d+$", re.IGNORECASE)
_FTD_PHYSICAL_PORT_NAME = re.compile(r"^Ethernet1/\d+$", re.IGNORECASE)
_ROUTE_PROTOCOLS = {
    1: "Other",
    2: "Local/connected",
    3: "Static",
    4: "ICMP",
    5: "EGP",
    6: "GGP",
    7: "HELLO",
    8: "RIP",
    9: "IS-IS",
    10: "ES-IS",
    11: "Cisco IGRP",
    12: "BBN SPF IGP",
    13: "OSPF",
    14: "BGP",
    15: "IDPR",
    16: "EIGRP",
    17: "DVMRP",
    42: "RPL",
}


def _route_counts(*tables: dict[Oid, Any]) -> dict[str, int]:
    counts: dict[str, int] = {}
    for table in tables:
        for value in table.values():
            if isinstance(value, int) and not isinstance(value, bool):
                name = _ROUTE_PROTOCOLS.get(value, f"Other ({value})")
                counts[name] = counts.get(name, 0) + 1
    return dict(sorted(counts.items()))


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace").strip("\x00").strip()
    return str(value).strip()


def _route_address(value: Any, address_type: int | None = None) -> str:
    """Format an SNMP InetAddress or return its printable value."""
    if isinstance(value, bytes):
        raw = value
        if address_type in (3, 4) and len(raw) in (8, 20):
            raw = raw[:-4]  # IPv4z / IPv6z address; omit the zone index.
        try:
            return str(ipaddress.ip_address(raw))
        except ValueError:
            return raw.decode("utf-8", errors="replace").strip("\x00")
    text = _text(value)
    try:
        return str(ipaddress.ip_address(text))
    except ValueError:
        return text


def _inet_route_index(index: Oid) -> tuple[str, int | None, str]:
    """Decode destination and next hop from an inetCidrRouteTable index.

    Some Cisco agents implement the route row indexes but omit the equivalent
    destination and next-hop columns. RFC 4293 encodes those addresses in the
    index, so they can still be displayed alongside the readable columns.
    """
    def address_at(offset: int) -> tuple[str, int]:
        if offset + 2 > len(index):
            return "", len(index)
        address_type, length = index[offset], index[offset + 1]
        end = offset + 2 + length
        if length < 0 or end > len(index):
            return "", len(index)
        raw = bytes(index[offset + 2 : end])
        return _route_address(raw, address_type), end

    destination, offset = address_at(0)
    if offset >= len(index):
        return destination, None, ""
    prefix = index[offset]
    offset += 1
    if offset >= len(index):
        return destination, prefix, ""
    policy_length = index[offset]
    offset += 1 + policy_length
    next_hop, _ = address_at(offset)
    return destination, prefix, next_hop


def _route_rows(
    protocol_v4: dict[Oid, Any],
    type_v4: dict[Oid, Any],
    dest_v4: dict[Oid, Any],
    mask_v4: dict[Oid, Any],
    next_v4: dict[Oid, Any],
    ifindex_v4: dict[Oid, Any],
    metric_v4: dict[Oid, Any],
    protocol_inet: dict[Oid, Any],
    type_inet: dict[Oid, Any],
    dest_type_inet: dict[Oid, Any],
    dest_inet: dict[Oid, Any],
    prefix_inet: dict[Oid, Any],
    next_type_inet: dict[Oid, Any],
    next_inet: dict[Oid, Any],
    ifindex_inet: dict[Oid, Any],
    metric_inet: dict[Oid, Any],
    ifnames: dict[Oid, Any],
    limit: int = 1000,
) -> tuple[list[dict[str, Any]], bool]:
    """Join routing table columns into concise, displayable route entries."""
    proto_names = {**_ROUTE_PROTOCOLS}
    type_names = {1: "Other", 2: "Reject", 3: "Local", 4: "Remote"}
    interfaces = {index[0]: _text(name) for index, name in ifnames.items() if index}
    rows: list[dict[str, Any]] = []
    seen: set[tuple[str, str, str, str]] = set()

    for index, protocol in protocol_v4.items():
        destination = _route_address(dest_v4.get(index))
        mask = _route_address(mask_v4.get(index))
        if not destination and len(index) >= 13:
            destination = ".".join(str(part) for part in index[:4])
        if not mask and len(index) >= 13:
            mask = ".".join(str(part) for part in index[4:8])
        try:
            prefix = ipaddress.IPv4Network(f"0.0.0.0/{mask}", strict=False).prefixlen
        except (ipaddress.AddressValueError, ipaddress.NetmaskValueError):
            prefix = None
        prefix_text = f"{destination}/{prefix}" if destination and prefix is not None else destination
        next_hop = _route_address(next_v4.get(index))
        ifindex = ifindex_v4.get(index)
        proto = proto_names.get(protocol, f"Other ({protocol})")
        key = (prefix_text, next_hop, proto, str(ifindex or ""))
        if not prefix_text or key in seen:
            continue
        seen.add(key)
        row: dict[str, Any] = {
            "prefix": prefix_text,
            "next_hop": next_hop or "Direct",
            "protocol": proto,
            "type": type_names.get(type_v4.get(index), ""),
            "interface": interfaces.get(ifindex, "") if isinstance(ifindex, int) else "",
        }
        metric = metric_v4.get(index)
        if isinstance(metric, int) and metric >= 0:
            row["metric"] = metric
        rows.append(row)

    for index, protocol in protocol_inet.items():
        dest_type = dest_type_inet.get(index)
        destination = _route_address(dest_inet.get(index), dest_type)
        prefix = prefix_inet.get(index)
        index_destination, index_prefix, index_next_hop = _inet_route_index(index)
        destination = destination or index_destination
        if not isinstance(prefix, int):
            prefix = index_prefix
        prefix_text = f"{destination}/{prefix}" if destination and isinstance(prefix, int) else destination
        next_hop = _route_address(next_inet.get(index), next_type_inet.get(index)) or index_next_hop
        ifindex = ifindex_inet.get(index)
        proto = proto_names.get(protocol, f"Other ({protocol})")
        key = (prefix_text, next_hop, proto, str(ifindex or ""))
        if not prefix_text or key in seen:
            continue
        seen.add(key)
        row = {
            "prefix": prefix_text,
            "next_hop": next_hop or "Direct",
            "protocol": proto,
            "type": type_names.get(type_inet.get(index), ""),
            "interface": interfaces.get(ifindex, "") if isinstance(ifindex, int) else "",
        }
        metric = metric_inet.get(index)
        if isinstance(metric, int) and metric >= 0:
            row["metric"] = metric
        rows.append(row)

    rows.sort(key=lambda route: (route["prefix"], route["protocol"], route["next_hop"], route["interface"]))
    return rows[:limit], len(rows) > limit


def _printable(value: Any) -> str:
    """Decode an OCTET STRING; render binary values (MACs) as hex."""
    if isinstance(value, bytes):
        if value and all(32 <= b < 127 for b in value):
            return value.decode("ascii")
        return ":".join(f"{b:02x}" for b in value)
    return _text(value)


def _device_for_mac(registry: dr.DeviceRegistry, mac: str) -> dr.DeviceEntry | None:
    """Look up a device by MAC across HA versions."""
    conn = (dr.CONNECTION_NETWORK_MAC, mac)
    for name in ("async_get_device_by_connection", "async_get_devices"):
        func = getattr(registry, name, None)
        if func is None:
            continue
        for call in (lambda f=func: f(conn), lambda f=func: f(connections={conn})):
            try:
                found = call()
            except TypeError:
                continue
            if found is None or isinstance(found, dr.DeviceEntry):
                return found
            return next(iter(found), None)
    return registry.async_get_device(connections={conn})


@dataclass
class StaticInfo:
    """Slow-changing switch facts, re-read every DISCOVERY_INTERVAL."""

    name: str = ""
    descr: str = ""
    model: str = ""
    manufacturer: str = ""
    firmware: str = ""
    location: str = ""
    is_hp: bool = False
    ports: dict[int, dict[str, Any]] = field(default_factory=dict)
    vpn_tunnels: dict[int, dict[str, str]] = field(default_factory=dict)
    loopbacks: dict[int, dict[str, str]] = field(default_factory=dict)
    routing: dict[str, Any] = field(default_factory=dict)
    lag_members: dict[int, list[int]] = field(default_factory=dict)
    neighbors: dict[int, dict[str, str]] = field(default_factory=dict)
    transceivers: dict[int, str] = field(default_factory=dict)
    mikrotik_optics: dict[int, MikrotikOptic] = field(default_factory=dict)
    vlans: dict[int, str] = field(default_factory=dict)
    pvid: dict[int, int] = field(default_factory=dict)
    vlan_ports: dict[int, dict[str, list[int]]] = field(default_factory=dict)
    sensors: dict[int, str] = field(default_factory=dict)
    has_poe: bool = False
    has_hp_poe_power: bool = False
    has_cpu: bool = False
    has_dot3: bool = False
    has_bcast: bool = False
    has_stp: bool = False
    has_hr_uptime: bool = False
    # physical port description from the router-side bp-ports script
    ext_order: list[int] = field(default_factory=list)
    ext_virtual: dict[int, str] = field(default_factory=dict)
    ext_sfp: set[int] = field(default_factory=set)
    hr_cpus: list[int] = field(default_factory=list)


def _parse_descr(descr: str) -> tuple[str, str, str]:
    """Return (manufacturer, model, firmware) from sysDescr."""
    firmware = ""
    match = re.search(r"revision\s+([\w.\-]+)", descr, re.IGNORECASE)
    if match:
        firmware = match.group(1)
    else:
        match = re.search(r"version\s+([\w.\-()]+)", descr, re.IGNORECASE)
        if match:
            firmware = match.group(1).rstrip(",")
    linux = re.match(r"^Linux\s+(\S+)\s+(\S+)", descr)
    if linux:
        return "Linux", "Router", linux.group(2)
    head = descr.split(",")[0].strip()
    manufacturer = head.split(" ")[0] if head else ""
    model = head
    # "HP J9773A 2530-24G-PoEP Switch" -> "2530-24G-PoEP"
    hp = re.match(r"^(HP|Aruba|HPE)\s+\w+\s+(.+?)(\s+Switch)?$", head)
    if hp:
        model = hp.group(2)
    return manufacturer, model, firmware


class BackplaneCoordinator(DataUpdateCoordinator[dict[str, Any]]):
    """Polls one switch."""

    config_entry: ConfigEntry

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        interval = int(entry.options.get(CONF_SCAN_INTERVAL, DEFAULT_SCAN_INTERVAL))
        super().__init__(
            hass,
            _LOGGER,
            config_entry=entry,
            name=f"{DOMAIN} {entry.title}",
            update_interval=timedelta(seconds=interval),
        )
        self.host: str = entry.data[CONF_HOST]
        self.client = build_client(dict(entry.data))
        self._events = bool(entry.options.get(CONF_PORT_EVENTS, True))
        self._new_device_events = bool(entry.options.get(CONF_NEW_DEVICE_EVENTS, True))
        # reachability (24 h outages) and known MAC addresses, persisted
        self.reach = Reachability()
        self._known_store: Store[dict[str, Any]] = Store(
            hass, 1, f"{DOMAIN}.known.{entry.entry_id}"
        )
        self._known: dict[str, Any] = {}
        self._known_seeded = False
        self._known_loaded = False
        self._prev_speed: dict[int, int] = {}
        self._fdb: dict[int, list[str]] = {}
        self._arp: dict[str, str] = {}
        self._fdb_ts = 0.0
        self.static: StaticInfo | None = None
        self._static_ts = 0.0
        self._counters: dict[int, tuple[float, int, int]] = {}
        self._boot_ts: float | None = None
        # health history (1 h window)
        self._err_hist: dict[int, deque[tuple[float, int]]] = {}
        self._flap_hist: dict[int, deque[float]] = {}
        self._prev_oper: dict[int, int] = {}
        self._bcast: dict[int, tuple[float, int]] = {}
        self._stp_hist: deque[tuple[float, int]] = deque()
        self._fmc_route_last_poll = 0.0
        self._fmc_routing: dict[str, Any] | None = None
        self._fmc_physical_port_map: dict[str, str] = {}
        self._fmc_route_lock = asyncio.Lock()
        self._meraki_route_last_poll = 0.0
        self._meraki_routing: dict[str, Any] | None = None
        self._meraki_route_lock = asyncio.Lock()
        # data volume per local day, persisted across restarts
        self._vol_store: Store[dict[str, Any]] = Store(
            hass, 1, f"{DOMAIN}.volume.{entry.entry_id}"
        )
        self._vol: dict[int, list[int]] = {}
        self._vol_day: str | None = None
        self._vol_loaded = False
        custom = (entry.options.get(CONF_PORT_FILTER) or "").strip()
        try:
            self._port_filter = re.compile(custom) if custom else None
        except re.error:
            _LOGGER.warning("Invalid port filter %r ignored", custom)
            self._port_filter = None
        self._auto_exclude = re.compile(AUTO_EXCLUDE, re.IGNORECASE)

    async def async_shutdown(self) -> None:
        """Close the socket when the entry unloads."""
        await super().async_shutdown()
        if self._vol_loaded:
            await self._vol_store.async_save(self._vol_data())
        if self._known_loaded:
            await self._known_store.async_save(self._known_data())
        self.client.close()

    def _vol_data(self) -> dict[str, Any]:
        return {"day": self._vol_day, "ports": {str(k): v for k, v in self._vol.items()}}

    async def _fill_virtual_ports(self, info: StaticInfo, values: dict[Oid, Any]) -> None:
        """Feed ports that only the bp-ports script knows into the normal IF-MIB path."""
        try:
            described = await self._read_port_script()
        except SnmpError as err:
            _LOGGER.debug("bp-ports not readable on %s: %s", self.host, err)
            return
        by_ref = {item["ref"]: item for item in described}
        for index, ref in info.ext_virtual.items():
            item = by_ref.get(ref)
            if item is None:
                continue
            up = bool(item["link"])
            values[IF_OPER_STATUS + (index,)] = 1 if up else 2
            values[IF_ADMIN_STATUS + (index,)] = 1
            values[IF_HIGH_SPEED + (index,)] = item["speed"] or 0
            if item["rx"] is not None and item["tx"] is not None:
                values[IF_HC_IN_OCTETS + (index,)] = item["rx"]
                values[IF_HC_OUT_OCTETS + (index,)] = item["tx"]
            values[IF_IN_ERRORS + (index,)] = 0
            values[IF_OUT_ERRORS + (index,)] = 0

    def _detect_cages(
        self,
        info: StaticInfo,
        classes: dict[Oid, Any],
        descrs: dict[Oid, Any],
    ) -> None:
        """Mark SFP/SFP+ cages that a line card describes ("48 GE + 2 XE + 2 GE")."""
        modules = [k for k, v in classes.items() if v == ENT_CLASS_MODULE]
        if not modules:
            return
        eth = sorted(i for i, p in info.ports.items() if p["kind"] == "eth")
        for key in modules:
            layout = module_port_layout(_text(descrs.get(key)))
            if not layout:
                continue
            copper, extra = layout
            if copper + extra != len(eth):
                continue
            info.ext_sfp.update(eth[copper:])
            return

    async def _read_port_script(self) -> list[dict[str, Any]]:
        lines = await self.client.walk(extend_oid(NS_EXTEND_OUT_LINE, PORTS_EXTEND_NAME))
        return parse_port_lines([_text(v) for _, v in sorted(lines.items())])

    async def _apply_port_script(
        self, info: StaticInfo, names: dict[Any, Any], aliases: dict[Any, Any], types: dict[Any, Any]
    ) -> None:
        """Replace the auto-detected ports with the device's own physical port list."""
        try:
            described = await self._read_port_script()
        except SnmpError:
            return
        if not described:
            return
        by_name = {_text(v): k[0] for k, v in names.items()}
        keep: dict[int, dict[str, Any]] = {i: p for i, p in info.ports.items() if p["kind"] == "lag"}
        for n, item in enumerate(described):
            index = by_name.get(item["ref"])
            if index is None:
                index = VIRTUAL_PORT_BASE + n
                info.ext_virtual[index] = item["ref"]
                alias = ""
            else:
                alias = _text(aliases.get((index,)))
            keep[index] = {"name": item["silk"], "alias": alias, "kind": "eth"}
            info.ext_order.append(index)
            if item["sfp"]:
                info.ext_sfp.add(index)
        info.ports = keep

    def _known_data(self) -> dict[str, Any]:
        return {
            "seeded": self._known_seeded,
            "macs": self._known,
            "reach": self.reach.to_dict(),
        }

    async def _known_prepare(self) -> None:
        """Load known MACs and the outage history once."""
        if self._known_loaded:
            return
        self._known_loaded = True
        stored = await self._known_store.async_load()
        if stored:
            self._known = dict(stored.get("macs") or {})
            self._known_seeded = bool(stored.get("seeded"))
            self.reach.restore(stored.get("reach"), time.time())

    def view(self) -> dict[str, Any] | None:
        """Last data with the current reachability; re-evaluated while offline."""
        if self.data is None:
            return None
        if self.last_update_success:
            return self.data
        data = dict(self.data)
        data["conn"] = self.reach.snapshot(time.time())
        data["health"] = evaluate(data)
        return data

    async def _vol_prepare(self) -> None:
        """Load the stored day volume once and roll over at local midnight."""
        today = dt_util.now().date().isoformat()
        if not self._vol_loaded:
            self._vol_loaded = True
            stored = await self._vol_store.async_load()
            if stored and stored.get("day") == today:
                self._vol = {
                    int(k): [int(v[0]), int(v[1])]
                    for k, v in (stored.get("ports") or {}).items()
                }
                self._vol_day = today
        if self._vol_day != today:
            self._vol = {}
            self._vol_day = today

    # ------------------------------------------------------------ discovery

    async def _discover(self) -> StaticInfo:
        client = self.client
        info = StaticInfo()

        system = await client.get([SYS_DESCR, SYS_OBJECT_ID, SYS_NAME, SYS_LOCATION])
        if SYS_DESCR not in system:
            raise SnmpError("sysDescr not readable")
        info.descr = _text(system.get(SYS_DESCR))
        info.name = _text(system.get(SYS_NAME)) or self.host
        info.location = _text(system.get(SYS_LOCATION))
        object_id = system.get(SYS_OBJECT_ID)
        info.is_hp = isinstance(object_id, tuple) and object_id[:7] == HP_ENTERPRISE
        info.manufacturer, info.model, info.firmware = _parse_descr(info.descr)
        vendor = detect_vendor(object_id, info.descr)
        if vendor:
            info.manufacturer = vendor

        types = await client.walk(IF_TYPE)
        names = await client.walk(IF_NAME)
        aliases = await client.walk(IF_ALIAS)

        # Routing tables are supported unevenly across platforms. Prefer the
        # IP-FORWARD-MIB IPv4 table and the IP-MIB inetCidrRouteTable, with the
        # inetCidrRouteNumber scalar as a total-count fallback (Firepower
        # exposes the scalar even when it does not expose the table).
        try:
            route_proto_v4 = await client.walk(IP_CIDR_ROUTE_PROTO, max_repetitions=16, max_results=5000)
            route_proto_inet = await client.walk(INET_CIDR_ROUTE_PROTO, max_repetitions=16, max_results=5000)
            route_types_v4 = await client.walk(IP_CIDR_ROUTE_TYPE, max_repetitions=16, max_results=5000)
            route_types_inet = await client.walk(INET_CIDR_ROUTE_TYPE, max_repetitions=16, max_results=5000)
            route_rows = _route_rows(
                route_proto_v4,
                route_types_v4,
                await client.walk(IP_CIDR_ROUTE_DEST, max_repetitions=16, max_results=5000),
                await client.walk(IP_CIDR_ROUTE_MASK, max_repetitions=16, max_results=5000),
                await client.walk(IP_CIDR_ROUTE_NEXTHOP, max_repetitions=16, max_results=5000),
                await client.walk(IP_CIDR_ROUTE_IFINDEX, max_repetitions=16, max_results=5000),
                await client.walk(IP_CIDR_ROUTE_METRIC1, max_repetitions=16, max_results=5000),
                route_proto_inet,
                route_types_inet,
                await client.walk(INET_CIDR_ROUTE_DEST_TYPE, max_repetitions=16, max_results=5000),
                await client.walk(INET_CIDR_ROUTE_DEST, max_repetitions=16, max_results=5000),
                await client.walk(INET_CIDR_ROUTE_PREFIX, max_repetitions=16, max_results=5000),
                await client.walk(INET_CIDR_ROUTE_NEXTHOP_TYPE, max_repetitions=16, max_results=5000),
                await client.walk(INET_CIDR_ROUTE_NEXTHOP, max_repetitions=16, max_results=5000),
                await client.walk(INET_CIDR_ROUTE_IFINDEX, max_repetitions=16, max_results=5000),
                await client.walk(INET_CIDR_ROUTE_METRIC1, max_repetitions=16, max_results=5000),
                names,
            )
            route_total_values = await client.get([INET_CIDR_ROUTE_NUMBER])
            route_total = route_total_values.get(INET_CIDR_ROUTE_NUMBER)
            protocol_counts = _route_counts(route_proto_v4, route_proto_inet)
            type_codes = {1: "Other", 2: "Reject", 3: "Local", 4: "Remote"}
            type_counts: dict[str, int] = {}
            for table in (route_types_v4, route_types_inet):
                for value in table.values():
                    if isinstance(value, int) and not isinstance(value, bool):
                        name = type_codes.get(value, f"Other ({value})")
                        type_counts[name] = type_counts.get(name, 0) + 1
            total = route_total if isinstance(route_total, int) and not isinstance(route_total, bool) else None
            if total is None and (route_proto_v4 or route_proto_inet):
                total = len(route_proto_v4) + len(route_proto_inet)
            info.routing = {
                "supported": total is not None or bool(protocol_counts),
                "total": total,
                "by_protocol": protocol_counts,
                "by_type": dict(sorted(type_counts.items())),
                "protocol_breakdown": bool(protocol_counts),
                "type_breakdown": bool(type_counts),
                "routes": route_rows[0],
                "routes_truncated": route_rows[1],
            }
        except (SnmpError, OSError) as err:
            _LOGGER.debug("Route tables unavailable on %s: %s", self.host, err)
            info.routing = {"supported": False, "total": None, "by_protocol": {}, "by_type": {}, "routes": [], "routes_truncated": False}

        all_names = {_text(v) for v in names.values()}
        has_switch_ports = any(re.match(r"^(lan\d+|wan\d*)$", n) for n in all_names)
        for suffix, if_type in sorted(types.items()):
            index = suffix[0]
            name = _text(names.get(suffix)) or str(index)
            if if_type == 24 and _LOOPBACK_NAME.match(name):
                info.loopbacks[index] = {
                    "name": name,
                    "alias": _text(aliases.get(suffix)),
                }
                continue
            # Standard VTI interfaces use ifType=tunnel(131), while some
            # firewall agents expose only the interface name reliably.
            if if_type == IFTYPE_TUNNEL or _VPN_TUNNEL_NAME.search(name):
                info.vpn_tunnels[index] = {
                    "name": name,
                    "alias": _text(aliases.get(suffix)),
                }
                continue
            if if_type == IFTYPE_LAG or (_LAG_NAME.match(name) and if_type != 24):
                kind = "lag"
            elif if_type in IFTYPE_ETHERNET or (
                if_type == 53
                and (
                    _FTD_PHYSICAL_PORT_NAME.fullmatch(name)
                    or (
                        re.search(r"firepower|secure firewall", f"{info.model} {info.descr}", re.IGNORECASE)
                        and re.fullmatch(r"(?:outside|inside)\d*", name, re.IGNORECASE)
                    )
                )
            ):
                kind = "eth"
            else:
                continue
            if self._port_filter is not None:
                if not self._port_filter.search(name):
                    continue
            else:
                if self._auto_exclude.match(name):
                    continue
                # DSA conduit (eth0) carries the switch ports on OpenWrt
                if has_switch_ports and re.match(r"^eth\d+$", name):
                    continue
            info.ports[index] = {
                "name": name,
                "alias": _text(aliases.get(suffix)),
                "kind": kind,
            }

        # A few firewall agents publish a VTI in ifName but omit its row
        # from ifType. Keep those as tunnel monitors too.
        for suffix, raw_name in names.items():
            if len(suffix) != 1:
                continue
            index = suffix[0]
            name = _text(raw_name)
            if index not in info.loopbacks and _LOOPBACK_NAME.match(name):
                info.loopbacks[index] = {
                    "name": name,
                    "alias": _text(aliases.get(suffix)),
                }
            if index in info.vpn_tunnels or not _VPN_TUNNEL_NAME.search(name):
                continue
            info.vpn_tunnels[index] = {
                "name": name,
                "alias": _text(aliases.get(suffix)),
            }

        await self._apply_port_script(info, names, aliases, types)
        # ENTITY-MIB hardware descriptions identify the chassis independently
        # of sysDescr, which often reports only the operating-system image.
        # Use the chassis class, not a hard-coded entPhysicalIndex (which is
        # vendor/platform-specific, e.g. index 1000 on some Catalyst models).
        entity_classes: dict[Oid, Any] = {}
        entity_descriptions: dict[Oid, Any] = {}
        try:
            entity_classes = await client.walk(ENT_PHYS_CLASS)
        except SnmpError as err:
            _LOGGER.debug("ENTITY-MIB class table not readable on %s: %s", self.host, err)
        try:
            entity_descriptions = await client.walk(ENT_PHYS_DESCR)
        except SnmpError as err:
            _LOGGER.debug("ENTITY-MIB description table not readable on %s: %s", self.host, err)
        hardware_model = ent_physical_model(entity_classes, entity_descriptions)
        if hardware_model:
            info.model = hardware_model

        if not info.ext_order:
            self._detect_cages(info, entity_classes, entity_descriptions)

        # trunk membership via ifStackTable (higher = trunk, lower = member)
        stack = await client.walk(IF_STACK_STATUS)
        for suffix in stack:
            if len(suffix) != 2:
                continue
            higher, lower = suffix
            if higher in info.ports and info.ports[higher]["kind"] == "lag":
                if lower in info.ports and info.ports[lower]["kind"] == "eth":
                    info.lag_members.setdefault(higher, []).append(lower)
        for members in info.lag_members.values():
            members.sort()

        # VLANs
        for suffix, value in (await client.walk(DOT1Q_VLAN_NAME)).items():
            info.vlans[suffix[-1]] = _text(value)
        for suffix, value in (await client.walk(DOT1Q_PVID)).items():
            if isinstance(value, int):
                info.pvid[suffix[0]] = value
        if info.vlans or info.pvid:
            base = await client.walk(DOT1D_BASE_PORT_IFINDEX, max_repetitions=16)
            bridge_to_if = {k[0]: v for k, v in base.items() if isinstance(v, int)}
            egress = {k[-1]: v for k, v in (await client.walk(DOT1Q_VLAN_CUR_EGRESS)).items()}
            untagged = {k[-1]: v for k, v in (await client.walk(DOT1Q_VLAN_CUR_UNTAGGED)).items()}
            if not egress:
                egress = {k[-1]: v for k, v in (await client.walk(DOT1Q_VLAN_STATIC_EGRESS)).items()}
                untagged = {k[-1]: v for k, v in (await client.walk(DOT1Q_VLAN_STATIC_UNTAGGED)).items()}
            membership = vlan_membership(egress, untagged, bridge_to_if)
            info.vlan_ports = {i: m for i, m in membership.items() if i in info.ports}

        # LLDP neighbours: local port number -> ifIndex
        local_ids = await client.walk(LLDP_LOC_PORT_ID)
        name_to_index = {p["name"]: i for i, p in info.ports.items()}
        local_to_if: dict[int, int] = {}
        for suffix, value in local_ids.items():
            local = suffix[0]
            port_id = _printable(value)
            if port_id in name_to_index:
                local_to_if[local] = name_to_index[port_id]
            elif local in info.ports:
                local_to_if[local] = local
        rem_name = await client.walk(LLDP_REM_SYS_NAME)
        rem_port = await client.walk(LLDP_REM_PORT_ID)
        rem_pdesc = await client.walk(LLDP_REM_PORT_DESC)
        rem_desc = await client.walk(LLDP_REM_SYS_DESC)
        rem_caps = await client.walk(LLDP_REM_CAP_ENABLED)
        try:
            rem_chassis = await client.walk(LLDP_REM_CHASSIS_ID)
            rem_ctype = await client.walk(LLDP_REM_CHASSIS_SUBTYPE)
        except SnmpError:
            rem_chassis, rem_ctype = {}, {}
        rem_addr: dict[tuple[int, ...], str] = {}
        for suffix in await client.walk(LLDP_REM_MAN_ADDR_IF):
            ip = lldp_ipv4(suffix)
            if ip:
                rem_addr.setdefault(suffix[:3], ip)
        for suffix in set(rem_name) | set(rem_port):
            if len(suffix) < 3:
                continue
            local = suffix[1]
            if_index = local_to_if.get(local, local)
            if if_index not in info.ports:
                continue
            info.neighbors[if_index] = {
                "name": _printable(rem_name.get(suffix))
                or lldp_chassis_name(rem_ctype.get(suffix), rem_chassis.get(suffix)),
                "port": _printable(rem_pdesc.get(suffix))
                or _printable(rem_port.get(suffix)),
                "descr": _text(rem_desc.get(suffix))[:120],
            }
            ip = rem_addr.get(suffix[:3])
            if ip:
                info.neighbors[if_index]["ip"] = ip
            caps = rem_caps.get(suffix)
            if isinstance(caps, bytes) and caps:
                info.neighbors[if_index]["switch"] = lldp_is_switch(caps)
                info.neighbors[if_index]["offer"] = lldp_suggestable(caps)

        # CDP cache: use only the existing authenticated SNMP session. LLDP
        # remains authoritative on a port; CDP fills gaps on Cisco neighbors.
        try:
            cdp_ids = await client.walk(CDP_CACHE_DEVICE_ID)
            cdp_ports = await client.walk(CDP_CACHE_DEVICE_PORT)
            cdp_platforms = await client.walk(CDP_CACHE_DEVICE_PLATFORM)
            cdp_caps = await client.walk(CDP_CACHE_DEVICE_CAPS)
            cdp_addresses = await client.walk(CDP_CACHE_DEVICE_ADDRESS)
            cdp_address_types = await client.walk(CDP_CACHE_DEVICE_ADDRESS_TYPE)
        except (SnmpError, OSError) as err:
            _LOGGER.debug("CDP neighbor table unavailable on %s: %s", self.host, err)
        else:
            for suffix, device_id in cdp_ids.items():
                if len(suffix) < 2:
                    continue
                local = suffix[0]
                if_index = local_to_if.get(local, local)
                if if_index not in info.ports or if_index in info.neighbors:
                    continue
                name = _printable(device_id)
                if not name:
                    continue
                neighbor = {
                    "name": name,
                    "port": _printable(cdp_ports.get(suffix)),
                    "descr": _printable(cdp_platforms.get(suffix))[:120],
                    "protocol": "cdp",
                }
                address = cdp_ipv4(cdp_addresses.get(suffix))
                # cdpCacheAddressType: 1=IP. Do not interpret other address
                # families as IPv4 even if their payload happens to be 4 bytes.
                if address and cdp_address_types.get(suffix) == 1:
                    neighbor["ip"] = address
                caps = cdp_caps.get(suffix)
                if caps is not None:
                    is_switch = cdp_is_switch(caps)
                    neighbor["switch"] = is_switch
                    neighbor["offer"] = is_switch and bool(neighbor.get("ip"))
                info.neighbors[if_index] = neighbor

        # pluggable transceivers (HP/Aruba ProVision)
        if info.is_hp:
            for suffix, value in (await client.walk(HP_XCVR_TYPE)).items():
                if suffix and suffix[0] in info.ports:
                    info.transceivers[suffix[0]] = _text(value) or "SFP"
        elif vendor == "MikroTik":
            try:
                optical_table = await client.walk(MIKROTIK_OPTICAL, max_repetitions=8)
            except (SnmpError, OSError) as err:
                _LOGGER.debug("MikroTik optical table not readable on %s: %s", self.host, err)
            else:
                info.mikrotik_optics = mikrotik_optics(optical_table, name_to_index)

        # EtherLike-MIB (duplex, FCS) - probe on the first ethernet port
        first_eth = next((i for i, p in info.ports.items() if p["kind"] == "eth"), None)
        if first_eth is not None:
            dot3 = await client.get([DOT3_DUPLEX + (first_eth,)])
            info.has_dot3 = bool(dot3)
            bcast = await client.get([IF_HC_IN_BCAST + (first_eth,)])
            info.has_bcast = bool(bcast)

        # spanning tree counters (only meaningful when STP is enabled)
        stp = await client.get([STP_TOP_CHANGES])
        info.has_stp = isinstance(stp.get(STP_TOP_CHANGES), int)

        # PoE capability
        poe = await client.get([PETH_MAIN_POWER])
        info.has_poe = PETH_MAIN_POWER in poe

        if not info.is_hp:
            loads = await client.walk(HR_PROCESSOR_LOAD)
            info.hr_cpus = sorted(suffix[0] for suffix in loads)
            hr_up = await client.get([HR_SYSTEM_UPTIME])
            info.has_hr_uptime = isinstance(hr_up.get(HR_SYSTEM_UPTIME), int)
        if info.is_hp:
            hp = await client.get([HP_CPU])
            info.has_cpu = HP_CPU in hp
            for suffix, value in (await client.walk(HP_SENSOR_DESCR)).items():
                info.sensors[suffix[0]] = _text(value)
            if info.has_poe:
                probe = await client.walk(HP_POE_PORT_POWER_MW, max_repetitions=8)
                info.has_hp_poe_power = bool(probe)

        _LOGGER.debug(
            "Discovered %s: %s ports, %s trunks, %s neighbours, poe=%s",
            self.host,
            len(info.ports),
            len(info.lag_members),
            len(info.neighbors),
            info.has_poe,
        )
        return info

    def _offer_neighbours(self, info: StaticInfo) -> None:
        """Suggest LLDP neighbour switches that answer SNMP and are not set up yet."""
        domain_data = self.hass.data.setdefault(DOMAIN, {})
        ignored = domain_data.get("ignored_neighbors", set())
        ignored_names = domain_data.get("ignored_neighbor_names", set())
        known = {
            entry.data.get(CONF_HOST)
            for entry in self.hass.config_entries.async_entries(DOMAIN, include_ignore=True, include_disabled=True)
        }
        known_names: set[str] = set()
        for entry in self.hass.config_entries.async_entries(DOMAIN, include_ignore=True, include_disabled=True):
            names = [entry.title]
            static = getattr(getattr(entry, "runtime_data", None), "static", None)
            if static is not None:
                names.append(static.name)
            known_names.update(identity for name in names if (identity := _neighbor_identity(name)))
        enabled = bool(self.config_entry.options.get(CONF_SUGGEST_NEIGHBOURS, True))
        seen_names: set[str] = set()
        for neighbour in info.neighbors.values():
            ip = neighbour.get("ip")
            name = neighbour.get("name") or ip or ""
            identity = _neighbor_identity(name)
            if not ip or ip in known or ip == self.host:
                continue
            known.add(ip)
            # A Catalyst switch can advertise every SVI address in CDP/LLDP.
            # Its hostname is stable across those records, so do not offer
            # its other routed interface addresses as separate devices.
            if ip in ignored or identity in ignored_names or identity in known_names:
                self._withdraw_suggestion(ip)
                continue
            if identity and identity in seen_names:
                self._withdraw_suggestion(ip)
                continue
            if identity:
                seen_names.add(identity)
            if not enabled or not neighbour.get("offer"):
                self._withdraw_suggestion(ip)
                continue
            if neighbour.get("protocol") == "cdp":
                # CDP is an explicit neighbor advertisement. Offer it for the
                # user's manual setup; do not probe it with inherited secrets.
                discovery_flow.async_create_flow(
                    self.hass,
                    DOMAIN,
                    context={"source": SOURCE_INTEGRATION_DISCOVERY},
                    data={
                        CONF_HOST: ip,
                        CONF_NAME: name,
                        "source_entry": self.config_entry.entry_id,
                    },
                )
                continue
            self.config_entry.async_create_background_task(
                self.hass,
                self._probe_and_offer(ip, name),
                f"{DOMAIN} probe {ip}",
            )

    async def _probe_and_offer(self, ip: str, name: str) -> None:
        """Suggest a neighbour only after it answered SNMP with our credentials."""
        cache: dict[str, tuple[float, bool]] = self.hass.data.setdefault(DOMAIN, {}).setdefault("probe", {})
        now = time.time()
        cached = cache.get(ip)
        if cached is not None and now - cached[0] < NEIGHBOUR_PROBE_TTL:
            answers = cached[1]
        else:
            data = {**self.config_entry.data, CONF_HOST: ip, CONF_PORT: DEFAULT_PORT}
            client = build_client(data, timeout=3.0, retries=1)
            try:
                values = await client.get([SYS_OBJECT_ID])
                answers = SYS_OBJECT_ID in values
            except (SnmpError, OSError):
                answers = False
            finally:
                client.close()
            cache[ip] = (now, answers)
            _LOGGER.debug("Neighbour %s (%s) answers SNMP: %s", name, ip, answers)
        if not answers:
            self._withdraw_suggestion(ip)
            return
        domain_data = self.hass.data.setdefault(DOMAIN, {})
        if (
            ip in domain_data.get("ignored_neighbors", set())
            or _neighbor_identity(name) in domain_data.get("ignored_neighbor_names", set())
        ):
            self._withdraw_suggestion(ip)
            return
        discovery_flow.async_create_flow(
            self.hass,
            DOMAIN,
            context={"source": SOURCE_INTEGRATION_DISCOVERY},
            data={
                CONF_HOST: ip,
                CONF_NAME: name,
                "source_entry": self.config_entry.entry_id,
            },
        )

    def _withdraw_suggestion(self, ip: str) -> None:
        """Remove an open discovery for a device that should not be suggested."""
        unique_id = f"{ip}:{DEFAULT_PORT}"
        for flow in self.hass.config_entries.flow.async_progress_by_handler(
            DOMAIN, match_context={"source": SOURCE_INTEGRATION_DISCOVERY}
        ):
            if flow.get("context", {}).get("unique_id") == unique_id:
                self.hass.config_entries.flow.async_abort(flow["flow_id"])

    async def async_restart_poe(self, index: int) -> None:
        """Power-cycle PoE on one port (needs SNMP write access)."""
        oid = PETH_PORT_ADMIN + (index,)
        await self.client.set_int(oid, 2)
        self._fire_simple(index, "poe_off")
        await asyncio.sleep(POE_RESTART_OFF_SECONDS)
        await self.client.set_int(oid, 1)
        self._fire_simple(index, "poe_on")
        await self.async_request_refresh()

    def _fire_simple(self, index: int, event: str) -> None:
        if self.static is not None and index in self.static.ports:
            self._fire(self.static, index, event)

    # ------------------------------------------------------------ MAC table

    async def _refresh_fdb(self, info: StaticInfo) -> None:
        """Read the forwarding database (MAC -> port) and, on routers, the ARP table."""
        client = self.client
        base = await client.walk(DOT1D_BASE_PORT_IFINDEX, max_repetitions=16)
        bridge_to_if = {k[0]: v for k, v in base.items() if isinstance(v, int)}
        fdb_raw = await client.walk(DOT1Q_TP_FDB_PORT, max_repetitions=16)
        mac_offset = 1  # index = fdbId.m1..m6
        if not fdb_raw:
            fdb_raw = await client.walk(DOT1D_TP_FDB_PORT, max_repetitions=16)
            mac_offset = 0
        fdb: dict[int, list[str]] = {}
        for suffix, bridge_port in fdb_raw.items():
            if not isinstance(bridge_port, int) or bridge_port == 0:
                continue
            mac_parts = suffix[mac_offset : mac_offset + 6]
            if len(mac_parts) != 6:
                continue
            mac = ":".join(f"{b:02x}" for b in mac_parts)
            if_index = bridge_to_if.get(bridge_port, bridge_port)
            if if_index in info.ports:
                fdb.setdefault(if_index, [])
                if mac not in fdb[if_index]:
                    fdb[if_index].append(mac)
        self._fdb = fdb
        arp_raw = await client.walk(IP_NET_TO_MEDIA_PHYS, max_repetitions=16)
        arp: dict[str, str] = {}
        for suffix, value in arp_raw.items():
            if isinstance(value, bytes) and len(value) == 6 and len(suffix) >= 5:
                arp[":".join(f"{b:02x}" for b in value)] = ".".join(str(x) for x in suffix[-4:])
        self._arp = arp
        shared = self.hass.data.setdefault(DOMAIN, {}).setdefault("arp", {})
        shared[self.host] = arp
        self._check_new_devices(info, fdb)

    def _check_new_devices(self, info: StaticInfo, fdb: dict[int, list[str]]) -> None:
        """Fire backplane_new_device for unknown MACs on edge ports."""
        if not fdb:
            return
        now = time.time()
        names = {i: p["name"] for i, p in info.ports.items()}
        if self._known_seeded:
            lag_members = {m for members in info.lag_members.values() for m in members}
            eligible = {
                i
                for i, macs in fdb.items()
                if info.ports.get(i, {}).get("kind") == "eth"
                and i not in lag_members
                and not (info.neighbors.get(i) or {}).get("switch")
                and len(macs) <= MAX_MACS_PER_PORT
            }
            new = find_new_macs(self._known, fdb, eligible)
            if new and self._new_device_events:
                for if_index, mac in new:
                    item = self._resolve_macs([mac])[0]
                    self.hass.bus.async_fire(
                        EVENT_NEW_DEVICE,
                        {
                            "device": self.config_entry.title,
                            "host": self.host,
                            "port": names.get(if_index, str(if_index)),
                            "mac": mac,
                            "vendor": item.get("v"),
                            "name": item.get("n"),
                            "ip": item.get("ip"),
                        },
                    )
                    _LOGGER.info("New device %s on %s port %s", mac, self.host, names.get(if_index))
        remember_macs(self._known, fdb, names, now)
        self._known_seeded = True
        self._known_store.async_delay_save(self._known_data, 60)

    def _resolve_macs(self, macs: list[str]) -> list[dict[str, Any]]:
        """Attach HA device names and IPs to MAC addresses."""
        registry = dr.async_get(self.hass)
        arp_all: dict[str, str] = {}
        for table in self.hass.data.get(DOMAIN, {}).get("arp", {}).values():
            arp_all.update(table)
        result = []
        for mac in macs[:MAX_MACS_PER_PORT]:
            item: dict[str, Any] = {"m": mac}
            device = _device_for_mac(registry, mac)
            if device is not None:
                item["n"] = device.name_by_user or device.name
            if mac in arp_all:
                item["ip"] = arp_all[mac]
            vendor = _vendor(mac)
            if vendor:
                item["v"] = vendor
            result.append(item)
        return result

    def _fire(self, info: StaticInfo, index: int, event: str, **extra: Any) -> None:
        if not self._events:
            return
        self.hass.bus.async_fire(
            EVENT_PORT,
            {
                "device": self.config_entry.title,
                "host": self.host,
                "port": info.ports[index]["name"],
                "event": event,
                **extra,
            },
        )

    # ------------------------------------------------------------ polling

    async def _async_update_data(self) -> dict[str, Any]:
        await self._known_prepare()
        try:
            return await self._update()
        except UpdateFailed:
            self.reach.fail(time.time())
            self._known_store.async_delay_save(self._known_data, 60)
            raise

    async def async_scan_lldp(self) -> None:
        """Force a fresh LLDP/CDP discovery before refreshing switch state."""
        self._static_ts = 0
        await self.async_request_refresh()

    def _fmc_route_options(self) -> dict[str, Any] | None:
        options = self.config_entry.options
        host = (options.get(CONF_FMC_HOST) or "").strip().rstrip("/")
        auth_mode = options.get(
            CONF_FMC_AUTH_MODE,
            "on_prem" if options.get(CONF_FMC_USERNAME) else "cloud",
        )
        username = (options.get(CONF_FMC_USERNAME) or "").strip()
        password = options.get(CONF_FMC_PASSWORD) or ""
        if not host or not password or (auth_mode == "on_prem" and not username):
            return None
        return {
            "host": host,
            "auth_mode": auth_mode,
            "username": username,
            "password": password,
            "device_id": (options.get(CONF_FMC_DEVICE_ID) or "").strip(),
            "domain_id": (options.get(CONF_FMC_DOMAIN_ID) or "").strip(),
            "api_version": options.get(CONF_FMC_API_VERSION, "7.4.1"),
            "verify_ssl": bool(options.get(CONF_FMC_VERIFY_SSL, True)),
        }

    @property
    def fmc_routes_enabled(self) -> bool:
        """Whether this device has an FMC REST API connection configured."""
        return self._fmc_route_options() is not None

    @property
    def meraki_routes_enabled(self) -> bool:
        """Whether this MX can use the already configured Meraki Dashboard API key."""
        model = str(self.static.model if self.static else "")
        return is_meraki_mx(model) and bool(credentials_from_entries(self.hass).get("api_key"))

    async def _poll_meraki_routes(self, *, force: bool = False) -> None:
        """Refresh MX connected VLANs and configured static routes from Meraki."""
        if self.static is None or not is_meraki_mx(str(self.static.model or "")):
            return
        settings = credentials_from_entries(self.hass)
        api_key = settings.get("api_key", "")
        if not api_key:
            return
        async with self._meraki_route_lock:
            now = time.monotonic()
            if not force and now - self._meraki_route_last_poll < FMC_ROUTE_POLL_INTERVAL:
                return
            self._meraki_route_last_poll = now
            client = MerakiRoutesClient(
                async_get_clientsession(self.hass),
                api_key,
                base_url=settings.get("base_url", "https://api.meraki.com/api/v1"),
            )
            try:
                self._meraki_routing = await client.get_routes(
                    host=self.host,
                    organization_id=settings.get("organization_id", ""),
                    device_name=str(
                        (self.static.name if self.static else "") or self.config_entry.title
                    ),
                    model=str(self.static.model if self.static else ""),
                )
                self._meraki_routing["last_polled"] = dt_util.now().isoformat()
            except MerakiApiError as err:
                _LOGGER.warning("Meraki route query failed for %s: %s", self.host, err)
                if self._meraki_routing is None:
                    self._meraki_routing = {
                        "supported": True,
                        "source": "Meraki Dashboard API · configured routes",
                        "total": None,
                        "by_protocol": {},
                        "by_type": {},
                        "by_vrf": {},
                        "protocol_breakdown": False,
                        "type_breakdown": False,
                        "routes": [],
                        "routes_truncated": False,
                        "api_enabled": True,
                    }
                self._meraki_routing["api_error"] = str(err)

    async def _poll_fmc_routes(self, *, force: bool = False) -> None:
        """Refresh live FTD route data through the FMC show-command API."""
        settings = self._fmc_route_options()
        if settings is None or self.static is None:
            return
        async with self._fmc_route_lock:
            now = time.monotonic()
            if not force and now - self._fmc_route_last_poll < FMC_ROUTE_POLL_INTERVAL:
                return
            self._fmc_route_last_poll = now
            client = FmcRoutesClient(
                async_get_clientsession(self.hass),
                base_url=settings["host"],
                username=settings["username"],
                password=settings["password"],
                auth_mode=settings["auth_mode"],
                domain_id=settings["domain_id"],
                api_version=settings["api_version"],
                verify_ssl=settings["verify_ssl"],
            )
            try:
                self._fmc_routing = await client.get_routes(
                    host=self.host,
                    name=[self.static.name or "", self.config_entry.title],
                    device_id=settings["device_id"],
                    domain_id=settings["domain_id"],
                )
                self._fmc_physical_port_map = dict(
                    self._fmc_routing.pop("physical_port_map", {})
                )
                self._fmc_routing["last_polled"] = dt_util.now().isoformat()
            except FmcApiError as err:
                _LOGGER.warning("FMC route query failed for %s: %s", self.host, err)
                if self._fmc_routing is None:
                    self._fmc_routing = {
                        "supported": True,
                        "source": "FMC REST API",
                        "total": None,
                        "by_protocol": {},
                        "by_type": {},
                        "by_vrf": {},
                        "protocol_breakdown": False,
                        "type_breakdown": False,
                        "routes": [],
                        "routes_truncated": False,
                        "api_enabled": True,
                    }
                self._fmc_routing["api_error"] = str(err)

    def _routing_for_display(self, snmp_routing: dict[str, Any]) -> dict[str, Any]:
        """Prefer live API data where configured, otherwise retain SNMP routes."""
        if self._fmc_route_options() is not None:
            result = self._fmc_routing
        elif self.meraki_routes_enabled:
            result = self._meraki_routing
        else:
            return snmp_routing
        routing = dict(result or {})
        routing["api_enabled"] = True
        if result is None:
            routing.update(
                {
                    "supported": True,
                    "total": None,
                    "by_protocol": {},
                    "by_type": {},
                    "by_vrf": {},
                    "protocol_breakdown": False,
                    "type_breakdown": False,
                    "routes": [],
                    "routes_truncated": False,
                }
            )
        return routing

    async def async_refresh_routes(self) -> dict[str, Any]:
        """Run an immediate API route refresh for the route-details button."""
        if self.static is None:
            await self.async_request_refresh()
        if self._fmc_route_options() is not None:
            await self._poll_fmc_routes(force=True)
            result = self._fmc_routing or {}
        elif self.meraki_routes_enabled:
            await self._poll_meraki_routes(force=True)
            result = self._meraki_routing or {}
        else:
            raise FmcApiError("No route API is available for this device")
        if self.data and self.static is not None:
            updated = dict(self.data)
            updated["routing"] = self._routing_for_display(self.static.routing)
            updated["physical_port_map"] = self._fmc_physical_port_map
            self.async_set_updated_data(updated)
        return result

    async def _update(self) -> dict[str, Any]:
        now_mono = time.monotonic()
        try:
            if self.static is None or now_mono - self._static_ts > DISCOVERY_INTERVAL:
                self.static = await self._discover()
                self._static_ts = now_mono
                self._offer_neighbours(self.static)
            if now_mono - self._fdb_ts > FDB_INTERVAL:
                try:
                    await self._refresh_fdb(self.static)
                except SnmpError as err:
                    _LOGGER.debug("MAC table not readable on %s: %s", self.host, err)
                self._fdb_ts = now_mono
            if self.fmc_routes_enabled and self._fmc_route_last_poll == 0.0:
                await self._poll_fmc_routes()
            if self.meraki_routes_enabled and self._meraki_route_last_poll == 0.0:
                await self._poll_meraki_routes()
            data = await self._poll(self.static)
            data["routing"] = self._routing_for_display(self.static.routing)
            data["physical_port_map"] = self._fmc_physical_port_map
            return data
        except SnmpTimeout as err:
            raise UpdateFailed(f"No SNMP response from {self.host}") from err
        except SnmpError as err:
            raise UpdateFailed(f"SNMP error from {self.host}: {err}") from err
        except OSError as err:
            raise UpdateFailed(f"Network error to {self.host}: {err}") from err

    async def _poll(self, info: StaticInfo) -> dict[str, Any]:
        client = self.client
        await self._vol_prepare()
        indexes = sorted(info.ports)
        if info.ext_order:
            indexes = info.ext_order + [i for i in indexes if i not in info.ext_order]

        oids: list[Oid] = [SYS_UPTIME]
        if info.has_hr_uptime:
            oids.append(HR_SYSTEM_UPTIME)
        for index in indexes:
            if index in info.ext_virtual:
                continue
            oids += [
                IF_OPER_STATUS + (index,),
                IF_ADMIN_STATUS + (index,),
                IF_HIGH_SPEED + (index,),
                IF_HC_IN_OCTETS + (index,),
                IF_HC_OUT_OCTETS + (index,),
                IF_IN_ERRORS + (index,),
                IF_OUT_ERRORS + (index,),
                IF_LAST_CHANGE + (index,),
            ]
        for index in info.vpn_tunnels:
            oids += [
                IF_OPER_STATUS + (index,),
                IF_HIGH_SPEED + (index,),
                IF_HC_IN_OCTETS + (index,),
                IF_HC_OUT_OCTETS + (index,),
                IF_IN_ERRORS + (index,),
                IF_OUT_ERRORS + (index,),
            ]
        for index in info.loopbacks:
            oids += [
                IF_OPER_STATUS + (index,),
                IF_HIGH_SPEED + (index,),
                IF_HC_IN_OCTETS + (index,),
                IF_HC_OUT_OCTETS + (index,),
                IF_IN_ERRORS + (index,),
                IF_OUT_ERRORS + (index,),
            ]
        eth = [i for i in indexes if info.ports[i]["kind"] == "eth" and i not in info.ext_virtual]
        if info.has_dot3:
            for i in eth:
                oids += [DOT3_DUPLEX + (i,), DOT3_FCS_ERRORS + (i,)]
        if info.has_bcast:
            oids += [IF_HC_IN_BCAST + (i,) for i in eth]
        if info.has_stp:
            oids += [STP_TOP_CHANGES, STP_TIME_SINCE_TC]
        for index in info.transceivers:
            oids += [HP_XCVR_TEMP + (index,), HP_XCVR_TX_POWER + (index,), HP_XCVR_RX_POWER + (index,)]
        if info.has_poe:
            oids += [PETH_MAIN_POWER, PETH_MAIN_STATUS, PETH_MAIN_CONSUMPTION]
            oids += [PETH_PORT_DETECTION + (i,) for i in eth]
            if info.has_hp_poe_power:
                oids += [HP_POE_PORT_POWER_MW + (i,) for i in eth]
        if info.has_cpu:
            oids.append(HP_CPU)
        oids += [HR_PROCESSOR_LOAD + (i,) for i in info.hr_cpus]
        oids += [HP_SENSOR_STATUS + (i,) for i in info.sensors]

        # run batches with limited parallelism (keeps latency low over VPN)
        size = client.max_varbinds
        batches = [oids[i : i + size] for i in range(0, len(oids), size)]
        semaphore = asyncio.Semaphore(3)

        async def run(batch: list[Oid]) -> dict[Oid, Any]:
            async with semaphore:
                return await client.get(batch)

        values: dict[Oid, Any] = {}
        for part in await asyncio.gather(*(run(b) for b in batches)):
            values.update(part)
        if SYS_UPTIME not in values:
            raise SnmpError("sysUpTime missing")
        if info.ext_virtual:
            await self._fill_virtual_ports(info, values)

        optical_values: dict[Oid, Any] = {}
        if info.mikrotik_optics:
            try:
                optical_values = await client.get(
                    oid for optic in info.mikrotik_optics.values() for oid in optic.poll_oids()
                )
            except (SnmpError, OSError) as err:
                _LOGGER.debug("MikroTik optical readings not readable on %s: %s", self.host, err)

        now = time.time()
        logical_rates: dict[int, dict[str, int]] = {}
        logical_indexes = set(info.vpn_tunnels) | set(info.loopbacks)
        for index in logical_indexes:
            hc_in = values.get(IF_HC_IN_OCTETS + (index,))
            hc_out = values.get(IF_HC_OUT_OCTETS + (index,))
            rate_in = rate_out = 0
            if isinstance(hc_in, int) and isinstance(hc_out, int):
                previous = self._counters.get(index)
                if previous is not None:
                    elapsed = now - previous[0]
                    d_in = hc_in - previous[1]
                    d_out = hc_out - previous[2]
                    if elapsed > 0 and d_in >= 0 and d_out >= 0:
                        rate_in = round(d_in * 8 / elapsed)
                        rate_out = round(d_out * 8 / elapsed)
                self._counters[index] = (now, hc_in, hc_out)
            logical_rates[index] = {
                "in": rate_in,
                "out": rate_out,
                "rate_available": isinstance(hc_in, int) and isinstance(hc_out, int),
                "spd": int(values.get(IF_HIGH_SPEED + (index,), 0) or 0),
                "ie": int(values.get(IF_IN_ERRORS + (index,), 0) or 0),
                "oe": int(values.get(IF_OUT_ERRORS + (index,), 0) or 0),
            }
        uptime_s = uptime_seconds(values[SYS_UPTIME], values.get(HR_SYSTEM_UPTIME)) or 0.0
        boot = now - uptime_s
        if self._boot_ts is None or abs(boot - self._boot_ts) > 120:
            self._boot_ts = boot

        lag_of: dict[int, str] = {}
        for lag_index, members in info.lag_members.items():
            for member in members:
                lag_of[member] = info.ports[lag_index]["name"]

        ports: list[dict[str, Any]] = []
        total_in = total_out = 0.0
        up_count = 0
        eth_count = 0
        poe_ports = 0
        day_in = day_out = 0
        for index in indexes:
            meta = info.ports[index]
            oper = values.get(IF_OPER_STATUS + (index,))
            admin = values.get(IF_ADMIN_STATUS + (index,))
            speed = values.get(IF_HIGH_SPEED + (index,), 0) or 0
            hc_in = values.get(IF_HC_IN_OCTETS + (index,))
            hc_out = values.get(IF_HC_OUT_OCTETS + (index,))
            rate_in = rate_out = 0.0
            if isinstance(hc_in, int) and isinstance(hc_out, int):
                prev = self._counters.get(index)
                if prev is not None:
                    elapsed = now - prev[0]
                    d_in = hc_in - prev[1]
                    d_out = hc_out - prev[2]
                    if elapsed > 0 and d_in >= 0 and d_out >= 0:
                        rate_in = d_in * 8 / elapsed
                        rate_out = d_out * 8 / elapsed
                        volume = self._vol.setdefault(index, [0, 0])
                        volume[0] += d_in
                        volume[1] += d_out
                self._counters[index] = (now, hc_in, hc_out)
            is_up = oper == 1
            port: dict[str, Any] = {
                "i": index,
                "n": meta["name"],
                "a": meta["alias"],
                "k": meta["kind"],
                "up": is_up,
                "adm": admin == 1,
                "spd": int(speed) if is_up else 0,
                "in": round(rate_in),
                "out": round(rate_out),
                "vd": list(self._vol.get(index, (0, 0))),
                "ie": int(values.get(IF_IN_ERRORS + (index,), 0) or 0),
                "oe": int(values.get(IF_OUT_ERRORS + (index,), 0) or 0),
            }
            if index in info.ext_sfp:
                port["f"] = True
            if is_up and speed:
                port["u"] = round(max(rate_in, rate_out) / (int(speed) * 1_000_000) * 100, 1)
            bcast = values.get(IF_HC_IN_BCAST + (index,))
            if isinstance(bcast, int):
                prev_b = self._bcast.get(index)
                if prev_b is not None and now > prev_b[0] and bcast >= prev_b[1]:
                    port["bc"] = round((bcast - prev_b[1]) / (now - prev_b[0]))
                self._bcast[index] = (now, bcast)
            # link since / flapping / error rate (health)
            last_change = values.get(IF_LAST_CHANGE + (index,))
            if isinstance(last_change, int) and last_change <= int(values[SYS_UPTIME]):
                port["ls"] = int(now - (int(values[SYS_UPTIME]) - last_change) / 100)
            if isinstance(oper, int):
                previous = self._prev_oper.get(index)
                flaps = self._flap_hist.setdefault(index, deque())
                if previous is not None and previous != oper:
                    flaps.append(now)
                    if meta["kind"] == "eth" and oper in (1, 2):
                        self._fire(info, index, "link_up" if oper == 1 else "link_down")
                self._prev_oper[index] = oper
                while flaps and now - flaps[0] > 3600:
                    flaps.popleft()
                port["flaps_h"] = len(flaps)
            if is_up and meta["kind"] == "eth":
                previous_speed = self._prev_speed.get(index)
                if previous_speed and speed and previous_speed != speed:
                    self._fire(info, index, "speed_change", old=previous_speed, new=int(speed))
                self._prev_speed[index] = int(speed)
            macs = self._fdb.get(index)
            if macs:
                port["mac_n"] = len(macs)
                if len(macs) <= MAX_MACS_PER_PORT:
                    port["mac"] = self._resolve_macs(macs)
            duplex = values.get(DOT3_DUPLEX + (index,))
            if duplex in (2, 3):
                port["dup"] = "half" if duplex == 2 else "full"
            fcs = values.get(DOT3_FCS_ERRORS + (index,))
            if isinstance(fcs, int):
                port["fcs"] = fcs
            err_total = port["ie"] + port["oe"] + (fcs if isinstance(fcs, int) else 0)
            hist = self._err_hist.setdefault(index, deque())
            if hist and err_total < hist[-1][1]:
                hist.clear()  # counter reset (reboot)
            hist.append((now, err_total))
            while len(hist) > 1 and now - hist[1][0] >= 3600:
                hist.popleft()
            if len(hist) > 1:
                port["err_h"] = err_total - hist[0][1]
            membership = info.vlan_ports.get(index)
            if index in info.pvid:
                port["vlan"] = info.pvid[index]
            elif membership and len(membership["u"]) == 1:
                port["vlan"] = membership["u"][0]
            if membership:
                tagged = [v for v in membership["t"] if v != port.get("vlan")]
                if tagged:
                    port["tag"] = tagged
            if index in lag_of:
                port["lag"] = lag_of[index]
            if meta["kind"] == "lag":
                port["mem"] = [
                    info.ports[m]["name"] for m in info.lag_members.get(index, [])
                ]
            if index in info.neighbors:
                port["nb"] = info.neighbors[index]
            if index in info.transceivers:
                port["sfp"] = {
                    "type": info.transceivers[index],
                    "t": xcvr_value(values.get(HP_XCVR_TEMP + (index,))),
                    "tx": xcvr_value(values.get(HP_XCVR_TX_POWER + (index,))),
                    "rx": xcvr_value(values.get(HP_XCVR_RX_POWER + (index,))),
                }
            elif index in info.mikrotik_optics and optical_values:
                optic = info.mikrotik_optics[index].readings(optical_values)
                if optic is not None:
                    port["sfp"] = optic
            if meta["kind"] == "eth":
                eth_count += 1
                if is_up:
                    up_count += 1
                total_in += rate_in
                total_out += rate_out
                day_in += port["vd"][0]
                day_out += port["vd"][1]
                detection = values.get(PETH_PORT_DETECTION + (index,))
                if isinstance(detection, int):
                    state = PETH_DETECTION_STATES.get(detection, "unknown")
                    port["poe"] = state
                    if state == "delivering":
                        poe_ports += 1
                    milliwatt = values.get(HP_POE_PORT_POWER_MW + (index,))
                    if isinstance(milliwatt, int) and milliwatt > 0:
                        port["pw"] = round(milliwatt / 1000, 1)
            ports.append(port)

        # trunk members carry the VLANs of their trunk
        by_name = {p["n"]: p for p in ports}
        for port in ports:
            if port["k"] != "lag":
                continue
            for member_name in port.get("mem", []):
                member = by_name.get(member_name)
                if member is None:
                    continue
                if "vlan" in port and "vlan" not in member:
                    member["vlan"] = port["vlan"]
                if port.get("tag") and not member.get("tag"):
                    member["tag"] = list(port["tag"])

        poe: dict[str, Any] | None = None
        if info.has_poe and PETH_MAIN_POWER in values:
            poe = {
                "budget": int(values.get(PETH_MAIN_POWER, 0)),
                "used": int(values.get(PETH_MAIN_CONSUMPTION, 0)),
                "on": values.get(PETH_MAIN_STATUS) == 1,
                "ports": poe_ports,
            }

        sensors = []
        for index, descr in sorted(info.sensors.items()):
            status = values.get(HP_SENSOR_STATUS + (index,))
            sensors.append(
                {
                    "id": index,
                    "name": descr,
                    "status": HP_SENSOR_STATES.get(status, "unknown")
                    if isinstance(status, int)
                    else "unknown",
                }
            )

        cpu = values.get(HP_CPU)
        if not isinstance(cpu, int) and info.hr_cpus:
            loads = [
                values[HR_PROCESSOR_LOAD + (i,)]
                for i in info.hr_cpus
                if isinstance(values.get(HR_PROCESSOR_LOAD + (i,)), int)
            ]
            cpu = round(sum(loads) / len(loads)) if loads else None
        stp: dict[str, Any] | None = None
        changes = values.get(STP_TOP_CHANGES)
        if isinstance(changes, int):
            if self._stp_hist and changes < self._stp_hist[-1][1]:
                self._stp_hist.clear()
            self._stp_hist.append((now, changes))
            while len(self._stp_hist) > 1 and now - self._stp_hist[1][0] >= 3600:
                self._stp_hist.popleft()
            stp = {"tc": changes}
            if len(self._stp_hist) > 1:
                stp["tc_h"] = changes - self._stp_hist[0][1]
            since = values.get(STP_TIME_SINCE_TC)
            if isinstance(since, int):
                stp["since"] = int(since / 100)
        data: dict[str, Any] = {
            "system": {
                "name": info.name,
                **({"layout": "row"} if info.ext_order else {}),
                "host": self.host,
                "model": info.model,
                "manufacturer": info.manufacturer,
                "firmware": info.firmware,
                "location": info.location,
                "descr": info.descr,
                "uptime": int(uptime_s),
                "boot_ts": int(self._boot_ts),
                "cpu": int(cpu) if isinstance(cpu, int) else None,
                "vlans": {str(k): v for k, v in sorted(info.vlans.items())},
            },
            "ports": ports,
            "vpn_tunnels": [
                {
                    "i": index,
                    "n": meta["name"],
                    "a": meta["alias"],
                    **logical_rates.get(index, {}),
                    "oper": values.get(IF_OPER_STATUS + (index,)),
                    "up": (
                        None
                        if values.get(IF_OPER_STATUS + (index,)) is None
                        or values.get(IF_OPER_STATUS + (index,)) == 4
                        else values.get(IF_OPER_STATUS + (index,)) == 1
                    ),
                }
                for index, meta in sorted(info.vpn_tunnels.items())
            ],
            "loopbacks": [
                {
                    "i": index,
                    "n": meta["name"],
                    "a": meta["alias"],
                    **logical_rates.get(index, {}),
                    "oper": values.get(IF_OPER_STATUS + (index,)),
                    "up": (
                        None
                        if values.get(IF_OPER_STATUS + (index,)) is None
                        or values.get(IF_OPER_STATUS + (index,)) == 4
                        else values.get(IF_OPER_STATUS + (index,)) == 1
                    ),
                }
                for index, meta in sorted(info.loopbacks.items())
            ],
            "routing": info.routing,
            "poe": poe,
            "stp": stp,
            "sensors": sensors,
            "totals": {
                "in": round(total_in),
                "out": round(total_out),
                "up": up_count,
                "total": eth_count,
                "day_in": day_in,
                "day_out": day_out,
            },
            "ts": int(now),
        }
        self.reach.ok(now, self._boot_ts)
        data["conn"] = self.reach.snapshot(now)
        data["health"] = evaluate(data)
        self._vol_store.async_delay_save(self._vol_data, 120)
        return data
