<p align="center">
  <img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/banner.jpg" alt="Backplane - SNMP Monitor" width="100%">
</p>

<p align="center">
  <b>Your network switch, live in Home Assistant.</b><br>
  Front-panel view with link speed, live traffic, PoE, LACP trunks and LLDP neighbours - straight from SNMP.
</p>

<p align="center">
  <a href="https://github.com/hacs/integration"><img src="https://img.shields.io/badge/HACS-Default-41BDF5.svg" alt="HACS Default"></a>
  <a href="https://github.com/jefanell/ha-backplane-home/releases"><img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/.github/badge-release.svg" alt="Release v0.10.19"></a>
  <img src="https://img.shields.io/badge/Home%20Assistant-2025.3%2B-41BDF5" alt="Home Assistant 2025.3+">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="License MIT"></a>
  <img src="https://img.shields.io/badge/SNMP-v2c%20%7C%20v3-00bceb" alt="SNMP v2c | v3">
  <a href="https://ko-fi.com/mb26dev"><img src="https://img.shields.io/badge/Ko--fi-support-FF5E5B?logo=ko-fi&logoColor=white" alt="Ko-fi"></a>
</p>

## 📸 Screenshots

<p align="center">
  <img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/network-map.jpg" alt="Network map: two sites, LLDP links coloured by load, a trunk, an offline switch and endpoint bubbles" width="900">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/card-desktop.jpg" alt="Switch front panel with PoE, trunk, health and port details" width="900">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/router-desktop.jpg" alt="Topology link between two switches and an OpenWrt router" width="900">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/vlan-view.jpg" alt="VLAN view" width="900">
</p>

<p align="center">
  <img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/qsfp-switch.jpg" alt="40G/10G spine switch with QSFP+ cages and CLI-style port names" width="900">
</p>

| Network map | Switch | Router | VLAN view | Offline |
|---|---|---|---|---|
| <img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/network-map-phone.jpg" alt="Network map on a phone" width="200"> | <img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/card-phone.jpg" alt="Switch on a phone" width="200"> | <img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/router-phone.jpg" alt="OpenWrt router on a phone" width="200"> | <img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/vlan-phone.jpg" alt="VLAN view on a phone" width="200"> | <img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/offline-phone.jpg" alt="Offline device on a phone" width="200"> |

## Features

- **Network map** - all Backplane devices in one live diagram, built automatically from LLDP and the MAC tables, with saved manual links for devices that do not report LLDP/CDP: tree from the internet uplink down, links coloured by load and drawn thicker for faster speeds, trunks as double lines with a badge, moving dots for live traffic, offline devices kept in place with a red dashed link, endpoints grouped per device, several sites with a VPN link between them, zoom, drag, PNG/SVG export, a "hide names" switch and a collapsible diagram
- **Front panel** - every port drawn like the real switch (odd/even rows, SFP/SFP+/QSFP cages, long interface names shortened like the CLI: `Fo 0/0`, `Te 0/24`, `Gi 1/0/1`), link LED coloured by speed (10M / 100M / 1G / 2.5G / 5G / 10G / 25G / 40G / 100G, the legend lists only the speeds in use), activity LED blinking with real traffic, utilisation bar per port
- **PoE** - budget bar, powered ports with a bolt icon and per-port watts (HP/Aruba ProCurve)
- **Trunks** - static and LACP trunks (ifStackTable) highlighted around their member ports
- **LLDP and CDP** - neighbors per port (name and remote port), shown on the panel and in a list; Cisco CDP is read through the existing SNMP session and eligible switch neighbors are offered for manual setup
- **Who is on which port** - the switch MAC table is matched with the devices Home Assistant already knows (and with the ARP table of a router), so a port shows *omv-qnap* instead of just *1 Gbit*
- **Topology** - click **Link devices** on the network map to create a persistent association between any two Backplane devices, with optional port labels; select the line to remove it later
- **Health score** - 0-100 per device with findings: hardware failures, PoE budget, rising error/CRC counters, flapping ports, half duplex, degraded trunks, saturated ports, broadcast storms, spanning-tree instability (loops), high CPU, recent reboots
- **PoE restart** - one button per PoE port power-cycles the connected device (camera, access point, phone); needs SNMP write access
- **Switch discovery** - neighbours found via LLDP or CDP (switches and routers with a management address) are offered as "Discovered" in Home Assistant for manual setup
- **SFP transceivers** - temperature and optical transmit / receive levels per SFP port with health warnings for weak light and hot optics (HP/Aruba ProVision and MikroTik RouterOS)
- **Data volume per day** - GB received and sent today per port and per device, resets at local midnight and survives restarts; shown on the card, in the health report and as sensors
- **Per-port sensors** - receive / transmit rate and utilisation per port for long-term statistics (disabled by default, enable the ports you care about)
- **Health report** - `backplane.health_report` returns an e-mail ready HTML report (plus plain text and structured findings)
- **SNMP walk service** - `backplane.snmp_walk` runs a bounded, read-only numeric OID walk against a configured device using its saved credentials; returns rows with full OIDs and decoded values
- **Hardware health** - power supply / fan status (HP/Aruba ProCurve)
- **Traffic chart** - last 60 minutes of switched traffic, seeded from the recorder
- **Port details** - tap a port: speed, in/out, utilisation, errors, VLAN, PoE, trunk, neighbour
- **VLAN view** - one tap colours every port by its VLAN (PVID), tagged VLANs appear as dots, the legend shows the VLAN names (Q-BRIDGE-MIB, trunk members inherit the VLANs of their trunk)
- **Reachability** - a connectivity entity per device with last contact and the outages of the last 24 h. Backplane checks the uptime when a device answers again: if it kept running, the gap is counted as a network path drop (VPN, WAN, routing) and not as an outage of the device. When a device stops answering the card shows a clear OFFLINE panel over the last known state and the health report lists every outage
- **VPN tunnel status** - one connectivity entity for each IF-MIB tunnel interface (including route-based VTI interfaces), polled through `ifOperStatus`; these are separate from physical switch ports
- **Live FTD routes** - for FMC-managed Firepower devices, enter either an on-prem FMC API account or a Cloud Delivered FMC regional API URL and Security Cloud Control API token in that firewall's Backplane options. **Show routes** fetches `show route all` across VRFs on demand; Backplane refreshes route rows and protocol counts every 15 minutes. The card lists route counts by BGP, OSPF, static, connected and other route types, plus per-VRF totals.
- **New device alerts** - `backplane_new_device` fires when an unknown MAC address shows up on an edge port (port, MAC, vendor, IP, Home Assistant name); uplinks and trunks are ignored, known addresses survive restarts, can be switched off in the options
- **Phone friendly** - one chassis with stacked port banks on narrow screens
- **Vendor badges** - 30+ vendors detected automatically, own logos per device possible
- **SNMP v2c and v3** - own async SNMP client (GET/GETBULK, USM with MD5/SHA/SHA-256 and AES-128/DES). No pysnmp, no blocking MIB loading, small UDP packets that also work over VPN tunnels
- **Automations** - `backplane_port_event` on link up/down and speed change, optional link entity per port
- **UI setup and reconfigure** - add a device with IP and community or v3 user; change connection settings later without deleting it; diagnostics download with secrets redacted

- **Routers / OpenWrt** - bridges, Wi-Fi, VPN and VLAN sub-interfaces are hidden automatically, the WAN port is highlighted and small devices get a single-row panel. CPU and uptime come from HOST-RESOURCES-MIB, so restarting `snmpd` is not mistaken for a reboot.

## Tested devices

Any device with IF-MIB works. PoE, LLDP, Q-BRIDGE, ENTITY and vendor data are used when the device provides them. These models have been running with Backplane, thanks to everyone who tested and reported back:

| Device | Firmware | Verified | Tested by |
|---|---|---|---|
| HP / Aruba 2530-24G-PoE+ (J9773A) | ArubaOS-Switch YA.16.11 | ports, PoE budget and per-port watts, PoE restart, LLDP, trunks, VLANs, MAC table, SFP optics, PSU/fan | [@mb26-dev](https://github.com/mb26-dev) |
| MikroTik CRS317-1G-16S+ | RouterOS | ports, SFP+ optics (temperature, TX/RX power) | [@BluThunder2k](https://github.com/BluThunder2k) ([#2](https://github.com/mb26-dev/ha-backplane/pull/2)) |
| MikroTik CSS106-5G-1S | SwOS 2.19 | ports, SFP cage, speed colours | [@feherneoh](https://github.com/feherneoh) ([#1](https://github.com/mb26-dev/ha-backplane/issues/1)) |
| Dell Networking S6000 | Dell OS 9.14 | 40G / 10G ports, QSFP+ cages, breakout ports, CLI-style port names | [@feherneoh](https://github.com/feherneoh) ([#1](https://github.com/mb26-dev/ha-backplane/issues/1)) |
| Ubiquiti EdgeSwitch 48 500W (ES-48-500W) | EdgeSwitch 1.12.0 | ports, SFP+ / SFP cages, LLDP neighbours, VLANs, trunks (PoE is not exposed over SNMP by this firmware) | [@gouthamravee](https://github.com/gouthamravee) ([#4](https://github.com/mb26-dev/ha-backplane/issues/4)) |
| Xiaomi AX3000T | OpenWrt 25 (net-snmp) | ports, WAN, LLDP neighbours via `lldp-snmp`, CPU / uptime | [@mb26-dev](https://github.com/mb26-dev) |
| GL.iNet Flint 4 (GL-BE14000) | GL firmware 4.9 (OpenWrt 21.02) | all 10 ports incl. 2.5G and SFP+ via `bp-ports`, LLDP neighbours | [@mb26-dev](https://github.com/mb26-dev) |

**Your device is missing or something looks off?** Open a [device support request](https://github.com/mb26-dev/ha-backplane/issues/new?template=device_support.yml). The form lists the exact `snmpwalk` commands, so you don't have to guess what is needed. Every device that works gets added here with your name.


## Installation

### HACS (recommended)

[![Open your Home Assistant instance and open this repository in HACS.](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=mb26-dev&repository=ha-backplane&category=integration)

1. Open **HACS** in Home Assistant, search for **Backplane** and install it.
2. Restart Home Assistant.
3. **Settings → Devices & services → Add integration → Backplane**.

<details>
<summary>Not showing up in HACS yet? Add it as a custom repository</summary>

1. HACS → ⋮ → **Custom repositories** → add `https://github.com/mb26-dev/ha-backplane`, type **Integration**.
2. Install **Backplane** and restart Home Assistant.

</details>

### Manual

Copy `custom_components/backplane` into your `config/custom_components/` folder and restart Home Assistant.

## Switch preparation

Enable SNMP with **read-only** access. Examples for HP/Aruba ProCurve:

SNMP v2c:
```
configure terminal
snmp-server community "your-ro-community" operator restricted
write memory
```

SNMP v3 (recommended):
```
configure terminal
snmpv3 enable
snmpv3 user "backplane" auth sha "auth-password" priv aes "priv-password"
snmpv3 group operatorauth user "backplane" sec-model ver3
write memory
```

Avoid leaving the factory `public` community with manager (write) rights enabled.

### Write access for PoE restart (optional)

The PoE restart buttons switch `pethPsePortAdminEnable` off and on again, which needs write access. Use a separate SNMPv3 user for that and enter it in Backplane instead of the read-only user:

```
configure terminal
snmpv3 user "backplane-rw" auth sha "auth-password" priv aes "priv-password"
snmpv3 group managerpriv user "backplane-rw" sec-model ver3
write memory
```

Without write access nothing breaks - pressing a button just shows that the switch refused the request.

## Setup

**Settings → Devices & services → Add integration → Backplane**, then enter:

| Field | Description |
|---|---|
| Host | IP or hostname of the switch |
| SNMP port | default 161 |
| SNMP version | v2c or v3 |
| Community | v2c read-only community |
| User / auth / privacy | v3 user, auth protocol (MD5, SHA-1, SHA-256) and password, privacy protocol (AES-128, DES, none) and password |
| Display name | optional, otherwise the switch's sysName |

Connection settings can be changed later with **⋮ → Reconfigure** on the device's integration entry.

### Discovered switches

Once one switch is set up, Backplane reads its LLDP neighbours. A neighbour that announces itself as a bridge or router and sends a management IPv4 address is first asked once via SNMP with the credentials of the switch that saw it (cached for 24 h). Only devices that answer show up under **Settings → Devices & services → Discovered**, so home routers and Wi-Fi repeaters without SNMP (e.g. a FRITZ!Box) are not suggested; devices that announce themselves as WLAN access point or telephone are skipped as well. Confirming a suggestion uses the same credentials; if they do not fit, the SNMP form opens for that device. Neighbour IPs with a hostname matching a configured switch are treated as that switch's SVIs, and additional addresses advertised with the same hostname are collapsed. The neighbour rows and topology map offer **Probe / add** and **Ignore permanently** controls; ignores are saved across restarts by address and hostname. The topology map can also show access points as LLDP neighbors, even when Backplane does not poll them directly. Empty neighbour and top-talker sections are omitted from switch panels.

Options: polling interval (default 30 s, 10-600 s), port events on/off, new device events on/off, neighbour suggestions on/off and an optional port filter (regular expression on the interface name, e.g. `^(wan|lan\d+)$`; empty = auto). Interface names, trunks, LLDP neighbours and VLANs are re-read every 10 minutes.

## Entities

<p align="center"><img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/device-page.jpg" alt="Backplane device in Home Assistant" width="700"></p>

| Entity | Description |
|---|---|
| `sensor.<switch>_backplane` | Ports up; attributes carry the full port map for the card (not stored in the recorder) |
| `sensor.<switch>_traffic_in` / `_traffic_out` | Total switched traffic in Mbit/s |
| `sensor.<switch>_ports_up` | Ports with link |
| `sensor.<switch>_cpu` | CPU load (HP/Aruba) |
| `sensor.<switch>_poe_power` / `_poe_budget` | PoE consumption and budget |
| `sensor.<switch>_last_boot` | Boot time |
| `sensor.<switch>_health` | Health score 0-100, attributes `grade`, `findings` |
| `binary_sensor.<switch>_connectivity` | On while the device answers SNMP; attributes `last_seen`, `since`, `outages_24h`, `downtime_24h_min`, `path_drops_24h`, `path_downtime_24h_min`, `outages` (each with `type`: `down` = device restarted, `path` = device kept running, only the network path dropped) |
| `binary_sensor.<switch>_health_problem` | On when there is a warning or critical finding |
| `binary_sensor.<switch>_power_supply` / `_fan` | Hardware problem (HP/Aruba) |
| `binary_sensor.<switch>_port_<n>_link` | Link state per port with speed, traffic, devices (disabled by default) |
| `binary_sensor.<device>_vpn_tunnel_<ifindex>` | Up/down status of an IF-MIB tunnel interface via `ifOperStatus` |
| `sensor.<switch>_port_<n>_sfp_temperature` / `_sfp_transmit_power` / `_sfp_receive_power` | Transceiver temperature (°C) and optical levels (dBm), only for ports with an SFP (HP/Aruba ProVision and MikroTik RouterOS) |
| `sensor.<switch>_volume_today_in` / `_out` | Data volume today in GB (all physical ports, resets at midnight) |
| `sensor.<switch>_port_<n>_receive` / `_transmit` | Traffic per port in Mbit/s (disabled by default) |
| `sensor.<switch>_port_<n>_utilisation` | Port utilisation in % of link speed (disabled by default) |
| `button.<switch>_port_<n>_poe_restart` | Power-cycle PoE on the port for 5 s (disabled by default, needs write access) |

### Port events

`backplane_port_event` with `device`, `host`, `port`, `event` (`link_up`, `link_down`, `speed_change` + `old`/`new`, `poe_off`, `poe_on`):

```yaml
triggers:
  - trigger: event
    event_type: backplane_port_event
    event_data:
      device: core-switch
      port: "14"
      event: link_down
```

### New devices

`backplane_new_device` with `device`, `host`, `port`, `mac`, `vendor`, `name`, `ip` fires once for every MAC address that appears on an edge port for the first time. The first MAC table read after setup only learns the addresses that are already there. Ports that carry an LLDP switch neighbour, trunk members and uplinks with more than 8 addresses are skipped. Turn it off under *Configure* if you do not need it.

```yaml
alias: New device on the network
triggers:
  - trigger: event
    event_type: backplane_new_device
actions:
  - action: notify.mobile_app_phone
    data:
      title: New device on {{ trigger.event.data.device }}
      message: >-
        Port {{ trigger.event.data.port }}:
        {{ trigger.event.data.name or trigger.event.data.vendor or 'unknown' }}
        ({{ trigger.event.data.mac }}{{ ', ' ~ trigger.event.data.ip if trigger.event.data.ip else '' }})
```

### Outages

```yaml
alias: Switch offline
triggers:
  - trigger: state
    entity_id: binary_sensor.core_switch_connectivity
    to: "off"
    for: "00:02:00"
actions:
  - action: notify.mobile_app_phone
    data:
      message: Core switch does not answer SNMP any more
```

## Health report

`backplane.health_report` evaluates all Backplane devices and returns `html`, `text` and `devices` (score, grade, findings). Example - weekly report by e-mail:

```yaml
alias: Backplane weekly health report
triggers:
  - trigger: time
    at: "08:00:00"
conditions:
  - condition: time
    weekday: mon
actions:
  - action: backplane.health_report
    response_variable: report
  - action: notify.send_message
    target:
      entity_id: notify.my_mail
    data:
      title: Switch Health Report
      message: "{{ report.text }}"
```

<p align="center"><img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/health-report.jpg" alt="Health report e-mail" width="560"></p>

For an HTML mail use the SMTP integration's legacy notify action (`notify.<smtp_name>`) with `data: {html: "{{ report.html }}"}`.

## SNMP walk

Use the `backplane.snmp_walk` action in **Developer Tools → Actions** (or an automation) to inspect an OID subtree without exposing the device's credentials. Set `host` to the address of a loaded Backplane device, `oid` to a numeric dotted OID, and optionally `max_results` (1–500, default 200). For example, `.1.3.6.1.2.1.31.1.1.1.1` walks IF-MIB `ifName`. The response includes `host`, `oid`, `count`, `truncated`, and `results` (`oid` and `value` per row). Only configured, loaded Backplane devices are accepted.

For troubleshooting VPN interfaces, run separate walks for:

| Table | OID |
|---|---|
| IF-MIB `ifName` | `.1.3.6.1.2.1.31.1.1.1.1` |
| IF-MIB `ifType` | `.1.3.6.1.2.1.2.2.1.3` |
| IF-MIB `ifOperStatus` | `.1.3.6.1.2.1.2.2.1.8` |
| IF-MIB `ifDescr` | `.1.3.6.1.2.1.2.2.1.2` |

Findings and thresholds:

| Level | Finding |
|---|---|
| critical | power supply / fan failure, PoE budget > 95 %, > 500 errors per hour on a port, trunk down, broadcast storm (≥ 5000 pkt/s on a port) |
| warning | PoE budget > 80 %, ≥ 10 errors per hour (incl. CRC), ≥ 3 link changes per hour, half duplex, trunk member down, CPU ≥ 80 %, port ≥ 95 % of link speed, ≥ 1000 broadcast pkt/s, ≥ 3 spanning-tree topology changes per hour, SFP receive level ≤ -20 dBm, SFP at ≥ 70 °C |
| info | reboot within 24 h, 10 Mbit link, port ≥ 80 % of link speed, a spanning-tree topology change in the last hour |

## Network map

A second card draws every Backplane device as one network diagram. Links come from LLDP (switch to switch, router to host), saved manual associations, the uplink from the WAN port, and endpoints from the MAC tables. Use **Collapse diagram** to hide the map while keeping its title and status visible; the collapsed state is remembered in that browser.

```yaml
type: custom:backplane-map
entities:
  - sensor.gw_01_backplane
  - sensor.core_sw_01_backplane
  - sensor.access_sw_01_backplane
```

- **Tree layout** from the internet uplink down (or left to right). Neighbours Backplane only sees over LLDP (Proxmox hosts, access points, an ISP router) become their own nodes; an ISP router found that way gets the internet above it.
- **Links**: colour by load (green below 30 %, yellow 30 to 70 %, red above 70 %), thickness by link speed, moving dots in the direction of the busier way, faster with more traffic. Trunks are one double line with a badge such as `Trk1 · 2×1G`.
- **Offline**: the device stays where it was, the link turns red and dashed with a broken-chain marker and the time it has been down. A blue dot on a node means the network path to it dropped in the last 24 h while the device kept running.
- **Endpoints**: one `+N` bubble per device for everything seen in its MAC table; tap it for the list per port.
- **Details**: tap a node for model, health, uptime, ports and outages; tap a link for both port sides, speed, load, traffic, errors and a traffic sparkline.
- **Zoom and drag**: scroll or pinch to zoom, drag the background to pan, drag a node to pin it (kept in this browser), **Fit** and **Reset layout** in the toolbar.
- **Export** as PNG or SVG. **Hide names** swaps device and site names for neutral ones (gw-01, sw-01, Site A) and hides addresses, handy for sharing a screenshot.

Several locations in one map, with the VPN between them:

```yaml
type: custom:backplane-map
title: Network map
vpn:
  label: Tailscale
  mode: mesh                              # chain (default), mesh or star
  latency_entity: sensor.vpn_latency      # optional, any sensor in ms
sites:
  - name: Site A
    entities:
      - sensor.gw_01_backplane
  - name: Site B
    entities:
      - sensor.core_sw_01_backplane
      - sensor.access_sw_01_backplane
  - name: Site C
    entities:
      - sensor.gw_02_backplane
```

The VPN line ends at each site's router; a site with only switches uses the ISP router found over LLDP. With `mode: chain` the sites are connected in the order listed, `mesh` connects every site with every other one (Tailscale, WireGuard full mesh), `star` connects all sites to `hub:` (a site name, default the first site). For full control list the tunnels yourself, each with its own latency sensor:

```yaml
vpn:
  label: Tailscale
  links:
    - from: Site A
      to: Site B
      latency_entity: sensor.ping_site_b
    - from: Site A
      to: Site C
      label: WireGuard
```

| Option | Description |
|---|---|
| `entities` | `sensor.*_backplane` entities (devices without a site) |
| `sites` | list of `name` + `entities`, each drawn as its own group |
| `vpn` | `true` or `label`, `latency_entity`, `mode` (`chain`, `mesh`, `star`), `hub`, `links`: dashed lines between the gateways of the sites |
| `title` | card title (default `Network map`, empty string hides it) |
| `layout` | `vertical` (default, top down) or `horizontal` (left to right) |
| `height` | height of the map area in px (default 560, 460 on phones) |
| `hide_names` | start with neutral names |
| `details` | `false` hides the details panel |
| `style`, `accent_color`, `glow`, … | the same appearance options as the switch card |

On phones the sites are stacked and the details panel moves below the map.

## Card

The card is bundled with the integration and loaded automatically - no extra resource needed.

```yaml
type: custom:backplane-card
entities:
  - sensor.core_switch_backplane
  - sensor.rack_switch_backplane
```

| Option | Description |
|---|---|
| `entity` / `entities` | one or more `sensor.*_backplane` entities |
| `order` (per entity) | number each device to choose its position below the diagram; lower numbers appear first, unnumbered devices follow in their configured order |
| `sfp_ports` | number of SFP ports at the end (auto: 4 for 28/52-port switches) |
| `topology` | `false` hides the link diagram between devices |
| `front_panel_only` | `true` shows only proportionally scaled front panels and device names, hides health, traffic, PoE, other measured interfaces, and detail sections, and groups smaller faceplates side by side when space allows |
| `style` | Cisco Cloud Control (default; existing `gold` style values remain supported), `theme` (follows your Home Assistant theme: card background, border, radius, shadow and primary colour) or `minimal` (no frame, no glow) |
| `accent_color` | colour for titles, chips, frame and panel outline, e.g. `"#00bceb"` or `var(--primary-color)` |
| `glow` | `none`, `soft`, `normal` or `strong` (`false` = `none`) |
| `glow_color` / `glow_blur` / `glow_spread` | fine-tune the glow (colour, blur and spread in px) |
| `background` / `border_color` | card background and border colour |
| `border_width` / `border_radius` | border width and corner radius in px |
| `chassis_color` | colour of the switch front panel |

### Appearance

The card ships with Cisco Cloud Control's midnight-blue background and cyan-to-blue, purple, pink and orange accents. The frame, glow and colours are adjustable in YAML or in the **Appearance** section of the visual editor:

```yaml
type: custom:backplane-card
entities:
  - sensor.core_switch_backplane
style: theme            # match the rest of your dashboard
glow: none
accent_color: var(--primary-color)
border_radius: 8
```

<p align="center"><img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/appearance.jpg" alt="Card styles: Cisco Cloud Control, theme (dark and light), custom accent" width="900"></p>

To style every Backplane card at once, set these variables in your theme. Card options still win over the theme:

```yaml
my-theme:
  backplane-accent-color: "#00bceb"
  backplane-background: "rgba(0,0,0,0.2)"
  backplane-border-color: "rgba(0,229,255,0.4)"
  backplane-border-width: 1px
  backplane-border-radius: 12px
  backplane-box-shadow: none
  backplane-chassis-color: "#2b2f33"
```

Colours accept hex, `rgb()`, `rgba()`, `var(--…)` and `color-mix()`. Values with other characters are ignored.

Link colours by speed - the legend only lists the speeds that are actually in use on the device:

<p align="center"><img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/speed-colours.jpg" alt="Port colours by link speed" width="900"></p>

Tap the **VLAN** chip in the header to colour the ports by VLAN. Untagged ports show their VLAN ID, tagged VLANs are drawn as dots under the port:

<p align="center"><img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/vlan-view.jpg" alt="VLAN view" width="900"></p>

When a device stops answering, the card switches to an OFFLINE panel with the time of the outage and the last contact, and dims the last known front panel:

<p align="center"><img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/offline.jpg" alt="Device offline" width="900"></p>

The card has a visual editor (device picker):

<p align="center"><img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/card-editor.jpg" alt="Card editor" width="420"></p>

### Vendor badges

Backplane recognises the vendor from `sysObjectID` and `sysDescr` and shows it in the panel. Detected out of the box:

Cisco · Cisco Meraki · HPE Aruba · HPE Comware · Juniper · Arista · Netgear · TP-Link (JetStream / Omada) · D-Link · Zyxel · Ubiquiti (UniFi / EdgeSwitch) · MikroTik · Huawei · Dell · Fortinet · Ruckus · Brocade · Extreme Networks · Alcatel-Lucent · Allied Telesis · Linksys · QNAP · Synology · Moxa · Hirschmann · Siemens · ZTE · 3Com · OpenWrt · pfSense · OPNsense · GL.iNet · Cudy

Backplane does not ship vendor logos. To show one, put your own image under `/config/www/` and set `logo:` for that entry (see below). `brand:` overrides the detected name.

Per entry in `entities` you can also set `name`, `sfp_ports`, `port_names` (e.g. `{"14": "NAS"}`; on routers `{"eth2": "WAN"}` marks the uplink as WAN when the device does not call it `wan`), `brand`, `model` (panel labels) and `logo` (image URL, e.g. `/local/logos/vendor.png`, shown on the panel instead of the brand text):

```yaml
type: custom:backplane-card
entities:
  - entity: sensor.core_switch_backplane
    name: Core switch
    sfp_ports: 4
  - entity: sensor.router_backplane
    name: Router
    brand: Xiaomi
    model: AX3000T · OpenWrt
```

### OpenWrt

```
apk add snmpd        # OpenWrt 25.x (opkg install snmpd on 24.x)
/etc/init.d/snmpd enable && /etc/init.d/snmpd start
```

#### Every physical port, with the labels printed on the case (GL.iNet)

Many routers hide some front-panel ports from Linux: on a GL.iNet Flint 4 the 2.5G ports and the SFP+ cage sit behind an extra switch chip and never show up as network interfaces. A small helper script reads the router's own port map (`/usr/share/gl-eth-ports.json`, `swconfig`) and hands Backplane the complete list in case order, with the printed labels, link, speed and byte counters:

<p align="center"><img src="https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/images/glinet-router.jpg" alt="GL.iNet router with all ports in case order" width="900"></p>

```
wget -O /usr/bin/bp-ports https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/extras/openwrt/bp-ports
chmod 755 /usr/bin/bp-ports && /usr/bin/bp-ports        # prints one line per port
uci set snmpd.bpports=extend
uci set snmpd.bpports.name='bp-ports'
uci set snmpd.bpports.prog='/usr/bin/bp-ports'
uci commit snmpd && /etc/init.d/snmpd restart
echo /usr/bin/bp-ports >> /etc/sysupgrade.conf
```

Backplane picks the list up on the next refresh (or after reloading the device) and draws the ports in one row, in case order. Other routers can provide the same `bp-ports` output (`port|<ifname or switch:port>|<label>|<copper or sfp>|<link 1/0>|<speed Mbit>|<rx bytes>|<tx bytes>`).

#### LLDP neighbours on OpenWrt

`lldpd` on OpenWrt is usually built without SNMP support. `extras/openwrt/lldp-snmp` bridges `lldpcli` into the LLDP-MIB via `pass_persist`, so neighbours (for example Proxmox hosts running `lldpd`) show up on the right port:

```
opkg install lldpd        # apk add lldpd on OpenWrt 25.x
wget -O /usr/bin/lldp-snmp https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/extras/openwrt/lldp-snmp
chmod 755 /usr/bin/lldp-snmp
uci set snmpd.lldp=pass
uci set snmpd.lldp.miboid='.1.0.8802.1.1.2'
uci set snmpd.lldp.prog='/usr/bin/lldp-snmp'
uci set snmpd.lldp.persist='1'
uci commit snmpd && /etc/init.d/snmpd restart
```

List the physical ports in `/etc/config/lldpd` one by one (`list interface 'lan1'` …); glob patterns are dropped by some builds.

#### Surviving firmware updates (GL.iNet and other vendor firmware)

Vendor firmware updates replace the whole system: `/etc/config` survives, packages installed with `opkg` or `apk` do not. After such an update `snmpd` and `lldpd` are gone and Backplane shows the router as offline. `extras/openwrt/bp-fix.sh` repairs that on its own: it reinstalls the packages if they are missing, restores `bp-ports` and `lldp-snmp`, keeps everything in `/etc/sysupgrade.conf` and starts the services. Run it once; it adds itself to `/etc/rc.local` and runs again 60 s after every boot:

```
wget -O /root/bp-fix.sh https://raw.githubusercontent.com/mb26-dev/ha-backplane/main/extras/openwrt/bp-fix.sh
sh /root/bp-fix.sh
cat /tmp/bp-fix.log        # after the next reboot
```

Plain OpenWrt updated with **Attended Sysupgrade** (LuCI or `owut`) rebuilds the image with your installed packages, so `snmpd` and `lldpd` stay; the script is not needed there, but does no harm.

## Support

If Backplane is useful to you, you can support the work on [Ko-fi](https://ko-fi.com/mb26dev).

## License

MIT
