"""Binary sensors for Backplane: reachability, health problem, hardware, port links."""

from __future__ import annotations

from homeassistant.components.binary_sensor import (
    BinarySensorDeviceClass,
    BinarySensorEntity,
)
from datetime import UTC, datetime
from typing import Any

from homeassistant.const import EntityCategory
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import BackplaneConfigEntry
from .coordinator import BackplaneCoordinator
from .entity import BackplaneEntity


async def async_setup_entry(
    hass: HomeAssistant,
    entry: BackplaneConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    coordinator = entry.runtime_data
    sensors = (coordinator.data or {}).get("sensors", [])
    entities: list[BinarySensorEntity] = [
        BackplaneConnectivitySensor(coordinator),
        BackplaneProblemSensor(coordinator),
    ]
    entities += [
        BackplaneHealthSensor(coordinator, item["id"], item["name"]) for item in sensors
    ]
    entities += [
        BackplanePortLinkSensor(coordinator, port["i"], port["n"])
        for port in (coordinator.data or {}).get("ports", [])
    ]
    async_add_entities(entities)

    known_tunnels: set[int] = set()

    def add_vpn_tunnel_sensors() -> None:
        tunnels = (coordinator.data or {}).get("vpn_tunnels", [])
        new_tunnels = [tunnel for tunnel in tunnels if tunnel["i"] not in known_tunnels]
        if not new_tunnels:
            return
        known_tunnels.update(tunnel["i"] for tunnel in new_tunnels)
        async_add_entities(
            [BackplaneVpnTunnelSensor(coordinator, tunnel["i"], tunnel["n"]) for tunnel in new_tunnels]
        )

    add_vpn_tunnel_sensors()
    entry.async_on_unload(coordinator.async_add_listener(add_vpn_tunnel_sensors))

    known_loopbacks: set[int] = set()

    def add_loopback_sensors() -> None:
        loopbacks = (coordinator.data or {}).get("loopbacks", [])
        new_loopbacks = [item for item in loopbacks if item["i"] not in known_loopbacks]
        if not new_loopbacks:
            return
        known_loopbacks.update(item["i"] for item in new_loopbacks)
        async_add_entities(
            [BackplaneLoopbackSensor(coordinator, item["i"], item["n"]) for item in new_loopbacks]
        )

    add_loopback_sensors()
    entry.async_on_unload(coordinator.async_add_listener(add_loopback_sensors))


def _iso(ts: float | None) -> str | None:
    return datetime.fromtimestamp(ts, tz=UTC).isoformat() if ts else None


class BackplaneConnectivitySensor(BackplaneEntity, BinarySensorEntity):
    """On while the device answers SNMP; outages of the last 24 h as attributes."""

    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_translation_key = "connectivity"

    def __init__(self, coordinator: BackplaneCoordinator) -> None:
        super().__init__(coordinator, "connectivity")

    @property
    def available(self) -> bool:
        return True

    @property
    def is_on(self) -> bool | None:
        online = self.coordinator.reach.online
        return None if online is None else online

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        snap = self.coordinator.reach.snapshot(datetime.now(UTC).timestamp())
        return {
            "last_seen": _iso(snap["last_seen"]),
            "since": _iso(snap["since"]),
            "outages_24h": snap["outages_24h"],
            "downtime_24h_min": round(snap["down_24h"] / 60, 1),
            "path_drops_24h": snap["path_drops_24h"],
            "path_downtime_24h_min": round(snap["path_down_24h"] / 60, 1),
            "outages": [
                {"start": _iso(start), "end": _iso(end), "type": kind or "open"}
                for start, end, kind in snap["outages"]
            ],
        }


class BackplaneProblemSensor(BackplaneEntity, BinarySensorEntity):
    """On when the health evaluation has a warning or critical finding."""

    _attr_device_class = BinarySensorDeviceClass.PROBLEM
    _attr_translation_key = "health_problem"

    def __init__(self, coordinator: BackplaneCoordinator) -> None:
        super().__init__(coordinator, "health_problem")

    @property
    def available(self) -> bool:
        return self.coordinator.data is not None

    @property
    def is_on(self) -> bool | None:
        data = self.coordinator.view()
        if not data:
            return None
        return data["health"]["grade"] != "healthy"


class BackplaneHealthSensor(BackplaneEntity, BinarySensorEntity):
    """On = problem."""

    _attr_device_class = BinarySensorDeviceClass.PROBLEM
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, coordinator: BackplaneCoordinator, sensor_id: int, name: str) -> None:
        super().__init__(coordinator, f"health_{sensor_id}")
        self._sensor_id = sensor_id
        self._attr_name = name.replace(" Sensor", "").strip() or f"Sensor {sensor_id}"

    def _item(self) -> dict | None:
        for item in (self.coordinator.data or {}).get("sensors", []):
            if item["id"] == self._sensor_id:
                return item
        return None

    @property
    def is_on(self) -> bool | None:
        item = self._item()
        if item is None or item["status"] in ("unknown", "not_present"):
            return None
        return item["status"] in ("bad", "warning")

    @property
    def extra_state_attributes(self) -> dict[str, str]:
        item = self._item()
        return {"status": item["status"]} if item else {}


class BackplanePortLinkSensor(BackplaneEntity, BinarySensorEntity):
    """Link state of one port (disabled by default)."""

    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_entity_registry_enabled_default = False
    _attr_translation_key = "port_link"

    def __init__(self, coordinator: BackplaneCoordinator, index: int, name: str) -> None:
        super().__init__(coordinator, f"port_{index}_link")
        self._index = index
        self._attr_translation_placeholders = {"port": name}

    def _port(self) -> dict | None:
        for port in (self.coordinator.data or {}).get("ports", []):
            if port["i"] == self._index:
                return port
        return None

    @property
    def is_on(self) -> bool | None:
        port = self._port()
        return None if port is None else bool(port["up"])

    @property
    def extra_state_attributes(self) -> dict:
        port = self._port()
        if not port:
            return {}
        attrs = {"speed_mbit": port.get("spd", 0), "in_bps": port.get("in", 0), "out_bps": port.get("out", 0)}
        for key, name in (("dup", "duplex"), ("lag", "trunk"), ("err_h", "errors_last_hour")):
            if key in port:
                attrs[name] = port[key]
        if port.get("mac"):
            attrs["devices"] = [m.get("n") or m["m"] for m in port["mac"]]
        return attrs


class BackplaneVpnTunnelSensor(BackplaneEntity, BinarySensorEntity):
    """IF-MIB operational status for a route-based VPN tunnel interface."""

    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY
    _attr_translation_key = "vpn_tunnel"

    def __init__(self, coordinator: BackplaneCoordinator, index: int, name: str) -> None:
        super().__init__(coordinator, f"vpn_tunnel_{index}")
        self._index = index
        self._interface_name = name
        self._attr_translation_placeholders = {"interface": name}

    def _tunnel(self) -> dict | None:
        for tunnel in (self.coordinator.data or {}).get("vpn_tunnels", []):
            if tunnel["i"] == self._index:
                return tunnel
        return None

    @property
    def available(self) -> bool:
        return super().available and self._tunnel() is not None

    @property
    def is_on(self) -> bool | None:
        tunnel = self._tunnel()
        return None if tunnel is None else tunnel["up"]

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        tunnel = self._tunnel()
        if tunnel is None:
            return {"if_index": self._index, "interface": self._interface_name}
        return {
            "if_index": self._index,
            "interface": tunnel["n"],
            "if_oper_status": tunnel["oper"],
            "description": tunnel["a"] or None,
        }


class BackplaneLoopbackSensor(BackplaneEntity, BinarySensorEntity):
    """IF-MIB operational status for a loopback interface."""

    _attr_device_class = BinarySensorDeviceClass.CONNECTIVITY

    def __init__(self, coordinator: BackplaneCoordinator, index: int, name: str) -> None:
        super().__init__(coordinator, f"loopback_{index}")
        self._index = index
        self._interface_name = name
        self._attr_name = f"{name} status"

    def _loopback(self) -> dict | None:
        for loopback in (self.coordinator.data or {}).get("loopbacks", []):
            if loopback["i"] == self._index:
                return loopback
        return None

    @property
    def available(self) -> bool:
        return super().available and self._loopback() is not None

    @property
    def is_on(self) -> bool | None:
        loopback = self._loopback()
        return None if loopback is None else loopback["up"]

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        loopback = self._loopback()
        if loopback is None:
            return {"if_index": self._index, "interface": self._interface_name}
        return {
            "if_index": self._index,
            "interface": loopback["n"],
            "if_oper_status": loopback["oper"],
            "description": loopback["a"] or None,
        }
