"""Constants for Backplane."""

from __future__ import annotations

DOMAIN = "backplane"
VERSION = "0.10.36"

CONF_COMMUNITY = "community"
CONF_SCAN_INTERVAL = "scan_interval"
CONF_FMC_HOST = "fmc_host"
CONF_FMC_USERNAME = "fmc_username"
CONF_FMC_PASSWORD = "fmc_password"
CONF_FMC_DEVICE_ID = "fmc_device_id"
CONF_FMC_API_VERSION = "fmc_api_version"
CONF_FMC_VERIFY_SSL = "fmc_verify_ssl"
CONF_FMC_AUTH_MODE = "fmc_auth_mode"
CONF_FMC_DOMAIN_ID = "fmc_domain_id"
FMC_ROUTE_POLL_INTERVAL = 900
CONF_PORT_FILTER = "port_filter"
CONF_PORT_EVENTS = "port_events"
CONF_NEW_DEVICE_EVENTS = "new_device_events"
CONF_SUGGEST_NEIGHBOURS = "suggest_neighbours"
CONF_SNMP_VERSION = "snmp_version"
CONF_V3_USER = "v3_user"
CONF_AUTH_PROTOCOL = "auth_protocol"
CONF_AUTH_PASSWORD = "auth_password"
CONF_PRIV_PROTOCOL = "priv_protocol"
CONF_PRIV_PASSWORD = "priv_password"

EVENT_PORT = "backplane_port_event"
EVENT_NEW_DEVICE = "backplane_new_device"
MAX_KNOWN_MACS = 4096
FDB_INTERVAL = 120
MAX_MACS_PER_PORT = 8

DEFAULT_PORT = 161
DEFAULT_COMMUNITY = "public"
DEFAULT_SCAN_INTERVAL = 30
MIN_SCAN_INTERVAL = 10
MAX_SCAN_INTERVAL = 600

# Interface names, trunks, LLDP neighbours, VLANs are re-read every 10 minutes
DISCOVERY_INTERVAL = 600

URL_BASE = "/backplane_static"
CARD_FILENAME = "backplane-card.js"

# ---- MIB-2 / IF-MIB
SYS_DESCR = (1, 3, 6, 1, 2, 1, 1, 1, 0)
SYS_OBJECT_ID = (1, 3, 6, 1, 2, 1, 1, 2, 0)
SYS_UPTIME = (1, 3, 6, 1, 2, 1, 1, 3, 0)
SYS_CONTACT = (1, 3, 6, 1, 2, 1, 1, 4, 0)
SYS_NAME = (1, 3, 6, 1, 2, 1, 1, 5, 0)
SYS_LOCATION = (1, 3, 6, 1, 2, 1, 1, 6, 0)

IF_TYPE = (1, 3, 6, 1, 2, 1, 2, 2, 1, 3)
IF_ADMIN_STATUS = (1, 3, 6, 1, 2, 1, 2, 2, 1, 7)
IF_OPER_STATUS = (1, 3, 6, 1, 2, 1, 2, 2, 1, 8)
IF_IN_ERRORS = (1, 3, 6, 1, 2, 1, 2, 2, 1, 14)
IF_OUT_ERRORS = (1, 3, 6, 1, 2, 1, 2, 2, 1, 20)
IF_LAST_CHANGE = (1, 3, 6, 1, 2, 1, 2, 2, 1, 9)
# EtherLike-MIB
DOT3_FCS_ERRORS = (1, 3, 6, 1, 2, 1, 10, 7, 2, 1, 3)
DOT3_DUPLEX = (1, 3, 6, 1, 2, 1, 10, 7, 2, 1, 19)
IF_NAME = (1, 3, 6, 1, 2, 1, 31, 1, 1, 1, 1)
IF_HC_IN_OCTETS = (1, 3, 6, 1, 2, 1, 31, 1, 1, 1, 6)
IF_HC_OUT_OCTETS = (1, 3, 6, 1, 2, 1, 31, 1, 1, 1, 10)
IF_HIGH_SPEED = (1, 3, 6, 1, 2, 1, 31, 1, 1, 1, 15)
IF_ALIAS = (1, 3, 6, 1, 2, 1, 31, 1, 1, 1, 18)
IF_STACK_STATUS = (1, 3, 6, 1, 2, 1, 31, 1, 2, 1, 3)

IFTYPE_ETHERNET = {6, 62, 69, 117}
IFTYPE_TUNNEL = 131

# Linux/OpenWrt report bridges, Wi-Fi, VPN and VLAN sub-interfaces as ethernet.
# These are never front-panel ports (auto mode).
AUTO_EXCLUDE = (
    r"^(lo|br-.*|br\d+|bridge.*|phy\d+-.*|wlan.*|mon\d*|tailscale.*|wg\d*|tun\d*|tap\d*"
    r"|veth.*|docker.*|ifb.*|sit\d*|gre.*|ip6tnl.*|pppoe-.*|dummy.*|bat\d*|.*\..*)$"
)

# ---- HOST-RESOURCES-MIB (Linux / OpenWrt CPU)
HR_PROCESSOR_LOAD = (1, 3, 6, 1, 2, 1, 25, 3, 3, 1, 2)
# system uptime of the host (sysUpTime only counts since the SNMP agent started)
HR_SYSTEM_UPTIME = (1, 3, 6, 1, 2, 1, 25, 1, 1, 0)
IFTYPE_LAG = 161

# ---- Q-BRIDGE-MIB
DOT1Q_VLAN_NAME = (1, 3, 6, 1, 2, 1, 17, 7, 1, 4, 3, 1, 1)
DOT1Q_PVID = (1, 3, 6, 1, 2, 1, 17, 7, 1, 4, 5, 1, 1)
# current VLAN membership (index timeMark.vid) and static fallback (index vid), PortList bitmaps
DOT1Q_VLAN_CUR_EGRESS = (1, 3, 6, 1, 2, 1, 17, 7, 1, 4, 2, 1, 4)
DOT1Q_VLAN_CUR_UNTAGGED = (1, 3, 6, 1, 2, 1, 17, 7, 1, 4, 2, 1, 5)
DOT1Q_VLAN_STATIC_EGRESS = (1, 3, 6, 1, 2, 1, 17, 7, 1, 4, 3, 1, 2)
DOT1Q_VLAN_STATIC_UNTAGGED = (1, 3, 6, 1, 2, 1, 17, 7, 1, 4, 3, 1, 4)

# ---- BRIDGE-MIB / Q-BRIDGE-MIB forwarding database (MAC table)
DOT1D_BASE_PORT_IFINDEX = (1, 3, 6, 1, 2, 1, 17, 1, 4, 1, 2)
DOT1Q_TP_FDB_PORT = (1, 3, 6, 1, 2, 1, 17, 7, 1, 2, 2, 1, 2)
DOT1D_TP_FDB_PORT = (1, 3, 6, 1, 2, 1, 17, 4, 3, 1, 2)
# IP-MIB ARP table (routers): ifIndex.a.b.c.d -> MAC
IP_NET_TO_MEDIA_PHYS = (1, 3, 6, 1, 2, 1, 4, 22, 1, 2)
# RFC 4292 routing tables and total route count (scalar suffix .0).
IP_CIDR_ROUTE_PROTO = (1, 3, 6, 1, 2, 1, 4, 24, 4, 1, 7)
IP_CIDR_ROUTE_TYPE = (1, 3, 6, 1, 2, 1, 4, 24, 4, 1, 6)
IP_CIDR_ROUTE_DEST = (1, 3, 6, 1, 2, 1, 4, 24, 4, 1, 1)
IP_CIDR_ROUTE_MASK = (1, 3, 6, 1, 2, 1, 4, 24, 4, 1, 2)
IP_CIDR_ROUTE_NEXTHOP = (1, 3, 6, 1, 2, 1, 4, 24, 4, 1, 4)
IP_CIDR_ROUTE_IFINDEX = (1, 3, 6, 1, 2, 1, 4, 24, 4, 1, 5)
IP_CIDR_ROUTE_METRIC1 = (1, 3, 6, 1, 2, 1, 4, 24, 4, 1, 10)
INET_CIDR_ROUTE_DEST_TYPE = (1, 3, 6, 1, 2, 1, 4, 24, 7, 1, 1)
INET_CIDR_ROUTE_DEST = (1, 3, 6, 1, 2, 1, 4, 24, 7, 1, 2)
INET_CIDR_ROUTE_PREFIX = (1, 3, 6, 1, 2, 1, 4, 24, 7, 1, 3)
INET_CIDR_ROUTE_NEXTHOP_TYPE = (1, 3, 6, 1, 2, 1, 4, 24, 7, 1, 5)
INET_CIDR_ROUTE_NEXTHOP = (1, 3, 6, 1, 2, 1, 4, 24, 7, 1, 6)
INET_CIDR_ROUTE_IFINDEX = (1, 3, 6, 1, 2, 1, 4, 24, 7, 1, 7)
INET_CIDR_ROUTE_METRIC1 = (1, 3, 6, 1, 2, 1, 4, 24, 7, 1, 12)
INET_CIDR_ROUTE_PROTO = (1, 3, 6, 1, 2, 1, 4, 24, 7, 1, 9)
INET_CIDR_ROUTE_TYPE = (1, 3, 6, 1, 2, 1, 4, 24, 7, 1, 8)
INET_CIDR_ROUTE_NUMBER = (1, 3, 6, 1, 2, 1, 4, 24, 6, 0)

# ---- LLDP-MIB
LLDP_LOC_PORT_ID = (1, 0, 8802, 1, 1, 2, 1, 3, 7, 1, 3)
LLDP_REM_CHASSIS_SUBTYPE = (1, 0, 8802, 1, 1, 2, 1, 4, 1, 1, 4)
LLDP_REM_CHASSIS_ID = (1, 0, 8802, 1, 1, 2, 1, 4, 1, 1, 5)
LLDP_REM_PORT_ID = (1, 0, 8802, 1, 1, 2, 1, 4, 1, 1, 7)
# ENTITY-MIB: module descriptions reveal how many front ports are cages
ENT_PHYS_DESCR = (1, 3, 6, 1, 2, 1, 47, 1, 1, 1, 1, 2)
ENT_PHYS_CLASS = (1, 3, 6, 1, 2, 1, 47, 1, 1, 1, 1, 5)
ENT_CLASS_CHASSIS = 3
ENT_CLASS_MODULE = 9
LLDP_REM_PORT_DESC = (1, 0, 8802, 1, 1, 2, 1, 4, 1, 1, 8)
LLDP_REM_SYS_NAME = (1, 0, 8802, 1, 1, 2, 1, 4, 1, 1, 9)
LLDP_REM_SYS_DESC = (1, 0, 8802, 1, 1, 2, 1, 4, 1, 1, 10)

# ---- POWER-ETHERNET-MIB (RFC 3621)
PETH_PORT_DETECTION = (1, 3, 6, 1, 2, 1, 105, 1, 1, 1, 6, 1)
PETH_MAIN_POWER = (1, 3, 6, 1, 2, 1, 105, 1, 3, 1, 1, 2, 1)
PETH_MAIN_STATUS = (1, 3, 6, 1, 2, 1, 105, 1, 3, 1, 1, 3, 1)
PETH_MAIN_CONSUMPTION = (1, 3, 6, 1, 2, 1, 105, 1, 3, 1, 1, 4, 1)

PETH_DETECTION_STATES = {
    1: "disabled",
    2: "searching",
    3: "delivering",
    4: "fault",
    5: "test",
    6: "other_fault",
}

# ---- HP / Aruba ProCurve (enterprise 11)
HP_ENTERPRISE = (1, 3, 6, 1, 4, 1, 11)
HP_POE_PORT_POWER_MW = (1, 3, 6, 1, 4, 1, 11, 2, 14, 11, 1, 9, 1, 1, 1, 3, 1)
HP_CPU = (1, 3, 6, 1, 4, 1, 11, 2, 14, 11, 5, 1, 9, 6, 1, 0)
HP_SENSOR_STATUS = (1, 3, 6, 1, 4, 1, 11, 2, 14, 11, 1, 2, 6, 1, 4)
HP_SENSOR_DESCR = (1, 3, 6, 1, 4, 1, 11, 2, 14, 11, 1, 2, 6, 1, 7)

HP_SENSOR_STATES = {
    1: "unknown",
    2: "bad",
    3: "warning",
    4: "good",
    5: "not_present",
}

# broadcast counters (IF-MIB ifXTable)
IF_HC_IN_BCAST = (1, 3, 6, 1, 2, 1, 31, 1, 1, 1, 9)
BCAST_WARN_PPS = 1000
BCAST_CRIT_PPS = 5000

# spanning tree (BRIDGE-MIB)
STP_TIME_SINCE_TC = (1, 3, 6, 1, 2, 1, 17, 2, 3, 0)
STP_TOP_CHANGES = (1, 3, 6, 1, 2, 1, 17, 2, 4, 0)
STP_TC_WARN_PER_HOUR = 3

# port utilisation
UTIL_WARN_PCT = 80

# PoE port control (POWER-ETHERNET-MIB pethPsePortAdminEnable, group 1)
PETH_PORT_ADMIN = (1, 3, 6, 1, 2, 1, 105, 1, 1, 1, 3, 1)
POE_RESTART_OFF_SECONDS = 5

# LLDP management address and capabilities (for discovery of neighbour switches)
LLDP_REM_MAN_ADDR_IF = (1, 0, 8802, 1, 1, 2, 1, 4, 2, 1, 3)
LLDP_REM_CAP_ENABLED = (1, 0, 8802, 1, 1, 2, 1, 4, 1, 1, 12)
LLDP_CAP_BRIDGE = 0x20
LLDP_CAP_ROUTER = 0x08
# NET-SNMP-EXTEND-MIB nsExtendOutLine; a router-side script named "bp-ports"
# describes the physical ports (silk labels, ports behind extra switch chips)
NS_EXTEND_OUT_LINE = (1, 3, 6, 1, 4, 1, 8072, 1, 3, 2, 4, 1, 2)
PORTS_EXTEND_NAME = "bp-ports"
VIRTUAL_PORT_BASE = 1_000_000
LLDP_CAP_WLAN_AP = 0x10
LLDP_CAP_TELEPHONE = 0x04
# ---- CISCO-CDP-MIB (read-only neighbor cache)
CDP_CACHE_DEVICE_ID = (1, 3, 6, 1, 4, 1, 9, 9, 23, 1, 2, 1, 1, 6)
CDP_CACHE_DEVICE_PORT = (1, 3, 6, 1, 4, 1, 9, 9, 23, 1, 2, 1, 1, 7)
CDP_CACHE_DEVICE_PLATFORM = (1, 3, 6, 1, 4, 1, 9, 9, 23, 1, 2, 1, 1, 8)
CDP_CACHE_DEVICE_CAPS = (1, 3, 6, 1, 4, 1, 9, 9, 23, 1, 2, 1, 1, 9)
CDP_CACHE_DEVICE_ADDRESS_TYPE = (1, 3, 6, 1, 4, 1, 9, 9, 23, 1, 2, 1, 1, 3)
CDP_CACHE_DEVICE_ADDRESS = (1, 3, 6, 1, 4, 1, 9, 9, 23, 1, 2, 1, 1, 4)
# a discovered neighbour is only suggested after it answered SNMP; result cached
NEIGHBOUR_PROBE_TTL = 24 * 3600

# HP-ICF-TRANSCEIVER-MIB hpicfXcvrInfoTable (indexed by ifIndex)
HP_XCVR = (1, 3, 6, 1, 4, 1, 11, 2, 14, 11, 5, 1, 82, 1, 1, 1, 1)
HP_XCVR_TYPE = HP_XCVR + (5,)
HP_XCVR_TEMP = HP_XCVR + (11,)  # thousandths of degrees Celsius
HP_XCVR_TX_POWER = HP_XCVR + (14,)  # thousandths of dBm
HP_XCVR_RX_POWER = HP_XCVR + (15,)  # thousandths of dBm
MIKROTIK_OPTICAL = (1, 3, 6, 1, 4, 1, 14988, 1, 1, 19, 1, 1)
XCVR_NO_LIGHT = -99999999
SFP_RX_WARN_DBM = -20.0
SFP_TEMP_WARN_C = 70.0

# reachability
OUTAGE_WINDOW_S = 24 * 3600
OUTAGE_WARN_S = 300
