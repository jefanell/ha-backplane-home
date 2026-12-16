"""Small parsers for MIB values (no Home Assistant imports, unit-testable)."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from .const import (
    ENT_CLASS_CHASSIS,
    ENT_CLASS_MODULE,
    LLDP_CAP_BRIDGE,
    LLDP_CAP_ROUTER,
    LLDP_CAP_TELEPHONE,
    LLDP_CAP_WLAN_AP,
    MIKROTIK_OPTICAL,
    XCVR_NO_LIGHT,
)

_OPTICAL_NAME = 2
_OPTICAL_WAVELENGTH = 5
_OPTICAL_TEMPERATURE = 6
_OPTICAL_TX_POWER = 9
_OPTICAL_RX_POWER = 10
_OPTICAL_MODULE_PRESENT = 13
_OPTICAL_PART_NUMBER = 14

_ENTITY_MODEL_PATTERNS = (
    re.compile(r"\bCISCO\d{4}/K9\b", re.IGNORECASE),
    re.compile(r"\b(?:WS-)?C\d{4,5}[A-Z0-9]*(?:-[A-Z0-9]+)*\b", re.IGNORECASE),
    re.compile(r"\bMS\d{3,4}-[A-Z0-9-]+\b", re.IGNORECASE),
    re.compile(r"\bM[RX]\d{2,3}[A-Z0-9-]*\b", re.IGNORECASE),
)


def ent_physical_model(
    classes: dict[tuple[int, ...], Any], descriptions: dict[tuple[int, ...], Any],
) -> str | None:
    """Return the chassis hardware model from ENTITY-MIB physical rows.

    Physical indexes are vendor-specific, so identify chassis rows by
    entPhysicalClass rather than assuming a fixed index such as 1000.
    Prefer a recognized model token from a chassis description; fall back to
    a useful chassis description when a vendor uses another model format.
    """
    rows = [
        (suffix, _entity_text(value))
        for suffix, value in descriptions.items()
        if _entity_text(value)
    ]
    if not rows:
        return None

    chassis = [(suffix, descr) for suffix, descr in rows if classes.get(suffix) == ENT_CLASS_CHASSIS]
    # Some agents expose descriptions but omit entPhysicalClass. In that
    # case, allow model-token matching across the table while filtering out
    # common module and power-supply part numbers that resemble chassis PIDs.
    candidates = chassis or [
        (suffix, descr)
        for suffix, descr in rows
        if classes.get(suffix) != ENT_CLASS_MODULE
        and not re.search(r"\b(?:NM-|PWR-|SFP-|GLC-|MA-MOD-|C3KX-PWR-)", descr, re.IGNORECASE)
    ]
    for _, descr in candidates:
        for pattern in _ENTITY_MODEL_PATTERNS:
            match = pattern.search(descr)
            if match:
                return match.group(0)

    for _, descr in chassis:
        cleaned = " ".join(descr.split()).strip()
        if not cleaned or len(cleaned) > 80:
            continue
        if re.search(r"\b(?:software|stack|switch|chassis)\b", cleaned, re.IGNORECASE):
            continue
        if re.fullmatch(r"c\d{2,4}xx[a-z0-9-]*", cleaned, re.IGNORECASE):
            continue
        return cleaned
    return None


def _entity_text(value: Any) -> str:
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace").strip("\x00 ")
    return str(value or "").strip()


def lldp_ipv4(suffix: tuple[int, ...]) -> str | None:
    """IPv4 address from an lldpRemManAddrTable index, if it is one."""
    # index: timeMark, localPort, remIndex, addrSubtype, addrLen, addr...
    if len(suffix) == 9 and suffix[3] == 1 and suffix[4] == 4:
        return ".".join(str(octet) for octet in suffix[5:9])
    return None


def sane_temperature(value: Any) -> int | float | None:
    """Return a plausible transceiver temperature in degC, None for sentinels.

    Some devices (MikroTik SwOS) report "no sensor" as -128, which arrives as
    the unsigned Gauge32 0xFFFFFF80 = 4294967168.
    """
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    if isinstance(value, int) and value >= 2**31:
        value -= 2**32
    if value <= -60 or value >= 150:
        return None
    return value


def xcvr_value(value: Any) -> float | None:
    """Convert a thousandths-unit transceiver reading, None when absent/dark."""
    if not isinstance(value, int):
        return None
    if value >= 2**31:
        value -= 2**32
    if value == XCVR_NO_LIGHT:
        return None
    return round(value / 1000, 2)


@dataclass(frozen=True)
class MikrotikOptic:
    """Discovered RouterOS optical row and its readable fields."""

    index: int
    label: str
    columns: tuple[int, ...]
    wavelength: int | None

    def poll_oids(self) -> list[tuple[int, ...]]:
        """Query only the columns implemented by the device."""
        return [MIKROTIK_OPTICAL + (column, self.index) for column in self.columns]

    def readings(self, values: dict[tuple[int, ...], Any]) -> dict[str, Any] | None:
        """Return the same temperature and power fields as the ProCurve poller."""
        row = {column: values.get(MIKROTIK_OPTICAL + (column, self.index)) for column in self.columns}
        if row.get(_OPTICAL_MODULE_PRESENT) == 0:
            return None
        temperature = sane_temperature(row.get(_OPTICAL_TEMPERATURE))
        tx = xcvr_value(row.get(_OPTICAL_TX_POWER))
        rx = xcvr_value(row.get(_OPTICAL_RX_POWER))
        if self.wavelength in (0, 65535):
            # Copper/DAC modules can report zero in unsupported optical columns.
            tx = None if tx == 0 else tx
            rx = None if rx == 0 else rx
        if temperature is None and tx is None and rx is None:
            # empty cage (SwOS keeps the row but every reading is a sentinel)
            return None
        return {
            "type": self.label,
            "t": temperature,
            "tx": tx,
            "rx": rx,
        }


def mikrotik_optics(
    table: dict[tuple[int, ...], Any], interfaces: dict[str, int],
) -> dict[int, MikrotikOptic]:
    """Map RouterOS optical rows to IF-MIB ports by interface name."""
    result: dict[int, MikrotikOptic] = {}
    for suffix, name in table.items():
        if len(suffix) != 2 or suffix[0] != _OPTICAL_NAME or not isinstance(name, bytes):
            continue
        index = suffix[1]
        if_index = interfaces.get(name.decode("utf-8", errors="replace").strip("\x00").strip())
        presence_key = (_OPTICAL_MODULE_PRESENT, index)
        if if_index is None or table.get(presence_key) == 0:
            continue
        metrics = tuple(
            column for column in (_OPTICAL_TEMPERATURE, _OPTICAL_TX_POWER, _OPTICAL_RX_POWER)
            if (column, index) in table
        )
        if not metrics:
            continue
        part = table.get((_OPTICAL_PART_NUMBER, index))
        label = part.decode("utf-8", errors="replace").strip("\x00").strip() if isinstance(part, bytes) else ""
        columns = metrics + ((_OPTICAL_MODULE_PRESENT,) if presence_key in table else ())
        result[if_index] = MikrotikOptic(
            index, label or "SFP", columns, table.get((_OPTICAL_WAVELENGTH, index)),
        )
    return result


def portlist(bitmap: Any) -> list[int]:
    """Bridge port numbers set in a Q-BRIDGE PortList (port 1 = MSB of octet 1)."""
    if not isinstance(bitmap, (bytes, bytearray)):
        return []
    ports = []
    for octet_index, octet in enumerate(bitmap):
        for bit in range(8):
            if octet & (0x80 >> bit):
                ports.append(octet_index * 8 + bit + 1)
    return ports


def vlan_membership(
    egress: dict[int, Any],
    untagged: dict[int, Any],
    bridge_to_if: dict[int, int],
) -> dict[int, dict[str, list[int]]]:
    """Per ifIndex the untagged ('u') and tagged ('t') VLAN IDs.

    ``egress``/``untagged`` map VLAN ID -> PortList bitmap. Bridge ports without
    a dot1dBasePortIfIndex entry are taken as ifIndex (common on small switches).
    """
    result: dict[int, dict[str, list[int]]] = {}
    for vid in sorted(egress):
        members = set(portlist(egress[vid]))
        plain = set(portlist(untagged.get(vid)))
        for bridge_port in sorted(members | plain):
            if_index = bridge_to_if.get(bridge_port, bridge_port)
            entry = result.setdefault(if_index, {"u": [], "t": []})
            key = "u" if bridge_port in plain else "t"
            if vid not in entry[key]:
                entry[key].append(vid)
    return result


def uptime_seconds(sys_ticks: Any, hr_ticks: Any) -> float | None:
    """Device uptime in seconds, preferring hrSystemUptime over sysUpTime.

    sysUpTime restarts with the SNMP agent (e.g. after ``snmpd`` is restarted on
    Linux/OpenWrt); hrSystemUptime counts since the host booted.
    """
    if isinstance(hr_ticks, int) and hr_ticks > 0:
        return hr_ticks / 100
    if isinstance(sys_ticks, int):
        return sys_ticks / 100
    return None


def lldp_is_switch(caps: Any) -> bool:
    """Bridge or router bit set in lldpRemSysCapEnabled."""
    return isinstance(caps, (bytes, bytearray)) and bool(caps) and bool(caps[0] & (LLDP_CAP_BRIDGE | LLDP_CAP_ROUTER))


def lldp_suggestable(caps: Any) -> bool:
    """Worth suggesting as a new Backplane device.

    Home routers and Wi-Fi repeaters (e.g. FRITZ!Box) announce bridge/router
    together with WLAN access point or telephone; real switches do not.
    """
    if not lldp_is_switch(caps):
        return False
    return not caps[0] & (LLDP_CAP_WLAN_AP | LLDP_CAP_TELEPHONE)


def cdp_ipv4(value: Any) -> str | None:
    """Format the CDP-MIB network-layer address when it is IPv4."""
    if isinstance(value, bytes) and len(value) == 4:
        return ".".join(str(octet) for octet in value)
    if isinstance(value, (tuple, list)) and len(value) == 4 and all(isinstance(v, int) and 0 <= v <= 255 for v in value):
        return ".".join(str(octet) for octet in value)
    return None


def cdp_is_switch(caps: Any) -> bool:
    """CDP capability bit 0x08 identifies a switch/bridge neighbor."""
    if isinstance(caps, int):
        return bool(caps & 0x08)
    if isinstance(caps, (bytes, bytearray)) and caps:
        return bool(caps[-1] & 0x08)
    return False


def parse_port_lines(lines: list[str]) -> list[dict[str, Any]]:
    """Parse the output of the router-side ``bp-ports`` script.

    One line per physical port in front-panel order:
    ``port|<ifname or switchN:P>|<silk label>|<copper|sfp>|<link 1/0>|<speed Mbit>|<rx bytes>|<tx bytes>``
    """

    def num(value: str) -> int | None:
        value = value.strip()
        return int(value) if value.isdigit() else None

    ports = []
    for line in lines:
        parts = line.strip().split("|")
        if len(parts) < 5 or parts[0] != "port" or not parts[1] or not parts[2]:
            continue
        parts += [""] * (8 - len(parts))
        link = parts[4].strip()
        ports.append(
            {
                "ref": parts[1].strip(),
                "silk": parts[2].strip()[:24],
                "sfp": parts[3].strip().lower() == "sfp",
                "link": None if link == "" else link == "1",
                "speed": num(parts[5]),
                "rx": num(parts[6]),
                "tx": num(parts[7]),
            }
        )
    return ports


def extend_oid(base: tuple[int, ...], name: str) -> tuple[int, ...]:
    """OID prefix of an nsExtend table row for ``name`` (length-prefixed ASCII)."""
    return base + (len(name),) + tuple(name.encode("ascii"))


_MODULE_HEAD = re.compile(r"\b(\d+)\s*(?:x\s*)?(?:GE|GbE|Gig\w*)\b(?:\s*PoE\+?)?\s*\+(.+)$", re.I)
_MODULE_EXTRA = re.compile(r"(\d+)\s*(?:x\s*)?(?:XE|XG|GE|GbE|SFP\+?|SFP28|10G|25G|40G)\b", re.I)


def module_port_layout(descr: str) -> tuple[int, int] | None:
    """Copper and cage count from a line-card description.

    Broadcom FASTPATH based switches (Ubiquiti EdgeSwitch, Netgear, ...) describe
    the front panel as "48 GE POE + 2 XE + 2 GE": the ports after the copper
    block are SFP / SFP+ cages.
    """
    match = _MODULE_HEAD.search(descr or "")
    if not match:
        return None
    extra = sum(int(n) for n in _MODULE_EXTRA.findall(match.group(2)))
    if not extra:
        return None
    return int(match.group(1)), extra


def lldp_chassis_name(subtype: Any, chassis: Any) -> str:
    """Use a locally assigned chassis ID (Windows LLDP: the hostname) as name."""
    if subtype != 7 or not isinstance(chassis, (bytes, str)):
        return ""
    raw = chassis.encode() if isinstance(chassis, str) else chassis
    if not raw or not all(32 <= b < 127 for b in raw):
        return ""
    return raw.decode("ascii").strip()
