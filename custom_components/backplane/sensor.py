"""Sensors for Backplane."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

from homeassistant.components.sensor import (
    SensorDeviceClass,
    SensorEntity,
    SensorEntityDescription,
    SensorStateClass,
)
from homeassistant.const import (
    PERCENTAGE,
    EntityCategory,
    UnitOfDataRate,
    UnitOfInformation,
    SIGNAL_STRENGTH_DECIBELS_MILLIWATT,
    UnitOfPower,
    UnitOfTemperature,
)
from homeassistant.core import HomeAssistant
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback

from . import BackplaneConfigEntry
from .coordinator import BackplaneCoordinator
from .entity import BackplaneEntity


@dataclass(frozen=True, kw_only=True)
class BackplaneSensorDescription(SensorEntityDescription):
    """Describes a Backplane sensor."""

    value_fn: Callable[[dict[str, Any]], Any]
    available_fn: Callable[[dict[str, Any]], bool] = lambda data: True


def _mbit(value: float) -> float:
    return round(value / 1_000_000, 2)


SENSORS: tuple[BackplaneSensorDescription, ...] = (
    BackplaneSensorDescription(
        key="traffic_in",
        translation_key="traffic_in",
        native_unit_of_measurement=UnitOfDataRate.MEGABITS_PER_SECOND,
        device_class=SensorDeviceClass.DATA_RATE,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=2,
        value_fn=lambda d: _mbit(d["totals"]["in"]),
    ),
    BackplaneSensorDescription(
        key="traffic_out",
        translation_key="traffic_out",
        native_unit_of_measurement=UnitOfDataRate.MEGABITS_PER_SECOND,
        device_class=SensorDeviceClass.DATA_RATE,
        state_class=SensorStateClass.MEASUREMENT,
        suggested_display_precision=2,
        value_fn=lambda d: _mbit(d["totals"]["out"]),
    ),
    BackplaneSensorDescription(
        key="volume_today_in",
        translation_key="volume_today_in",
        native_unit_of_measurement=UnitOfInformation.GIGABYTES,
        device_class=SensorDeviceClass.DATA_SIZE,
        state_class=SensorStateClass.TOTAL_INCREASING,
        suggested_display_precision=2,
        value_fn=lambda d: round(d["totals"]["day_in"] / 1e9, 3),
    ),
    BackplaneSensorDescription(
        key="volume_today_out",
        translation_key="volume_today_out",
        native_unit_of_measurement=UnitOfInformation.GIGABYTES,
        device_class=SensorDeviceClass.DATA_SIZE,
        state_class=SensorStateClass.TOTAL_INCREASING,
        suggested_display_precision=2,
        value_fn=lambda d: round(d["totals"]["day_out"] / 1e9, 3),
    ),
    BackplaneSensorDescription(
        key="ports_up",
        translation_key="ports_up",
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda d: d["totals"]["up"],
    ),
    BackplaneSensorDescription(
        key="cpu",
        translation_key="cpu",
        native_unit_of_measurement=PERCENTAGE,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda d: d["system"]["cpu"],
        available_fn=lambda d: d["system"]["cpu"] is not None,
    ),
    BackplaneSensorDescription(
        key="poe_power",
        translation_key="poe_power",
        native_unit_of_measurement=UnitOfPower.WATT,
        device_class=SensorDeviceClass.POWER,
        state_class=SensorStateClass.MEASUREMENT,
        value_fn=lambda d: d["poe"]["used"],
        available_fn=lambda d: d["poe"] is not None,
    ),
    BackplaneSensorDescription(
        key="poe_budget",
        translation_key="poe_budget",
        native_unit_of_measurement=UnitOfPower.WATT,
        device_class=SensorDeviceClass.POWER,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=lambda d: d["poe"]["budget"],
        available_fn=lambda d: d["poe"] is not None,
    ),
    BackplaneSensorDescription(
        key="boot_time",
        translation_key="boot_time",
        device_class=SensorDeviceClass.TIMESTAMP,
        entity_category=EntityCategory.DIAGNOSTIC,
        value_fn=lambda d: datetime.fromtimestamp(d["system"]["boot_ts"], tz=UTC),
    ),
)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: BackplaneConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    coordinator = entry.runtime_data
    entities: list[SensorEntity] = [
        BackplaneMapSensor(coordinator),
        BackplaneHealthSensor(coordinator),
    ]
    data = coordinator.data or {}
    for description in SENSORS:
        if description.key == "cpu" and data.get("system", {}).get("cpu") is None:
            continue
        if description.key.startswith("poe") and not data.get("poe"):
            continue
        entities.append(BackplaneSensor(coordinator, description))
    for port in data.get("ports", []):
        for kind in ("rx", "tx", "util"):
            entities.append(BackplanePortSensor(coordinator, port["i"], port["n"], kind))
        if "sfp" in port:
            for kind in ("t", "tx", "rx"):
                entities.append(BackplaneSfpSensor(coordinator, port["i"], port["n"], kind))
    async_add_entities(entities)


class BackplaneSensor(BackplaneEntity, SensorEntity):
    """Scalar switch metric."""

    entity_description: BackplaneSensorDescription

    def __init__(
        self, coordinator: BackplaneCoordinator, description: BackplaneSensorDescription
    ) -> None:
        super().__init__(coordinator, description.key)
        self.entity_description = description

    @property
    def available(self) -> bool:
        return (
            super().available
            and self.coordinator.data is not None
            and self.entity_description.available_fn(self.coordinator.data)
        )

    @property
    def native_value(self) -> Any:
        return self.entity_description.value_fn(self.coordinator.data)


class BackplaneMapSensor(BackplaneEntity, SensorEntity):
    """Full port map for the Backplane card (attributes are not recorded)."""

    _attr_translation_key = "port_map"
    _attr_icon = "mdi:switch"
    _unrecorded_attributes = frozenset(
        {"backplane", "system", "ports", "vpn_tunnels", "loopbacks", "routing", "physical_port_map", "poe", "sensors", "totals", "ts", "health", "stp", "conn"}
    )

    def __init__(self, coordinator: BackplaneCoordinator) -> None:
        super().__init__(coordinator, "port_map")

    @property
    def available(self) -> bool:
        # stays available while the device is offline so the card can show the
        # last known state together with the outage
        return self.coordinator.data is not None

    @property
    def native_value(self) -> int | None:
        data = self.coordinator.data
        if not data or not self.coordinator.last_update_success:
            return 0 if data else None
        return data["totals"]["up"]

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        data = self.coordinator.view()
        if not data:
            return {"backplane": True}
        return {
            "backplane": True,
            "system": data["system"],
            "ports": data["ports"],
            "vpn_tunnels": data.get("vpn_tunnels", []),
            "loopbacks": data.get("loopbacks", []),
            "routing": data.get("routing", {}),
            "physical_port_map": data.get("physical_port_map", {}),
            "poe": data["poe"],
            "sensors": data["sensors"],
            "totals": data["totals"],
            "health": data.get("health"),
            "stp": data.get("stp"),
            "conn": data.get("conn"),
            "ts": data["ts"],
        }


class BackplaneHealthSensor(BackplaneEntity, SensorEntity):
    """Health score 0-100 with findings."""

    _attr_translation_key = "health"
    _attr_icon = "mdi:heart-pulse"
    _attr_native_unit_of_measurement = "%"
    _attr_state_class = SensorStateClass.MEASUREMENT
    _unrecorded_attributes = frozenset({"findings"})

    def __init__(self, coordinator: BackplaneCoordinator) -> None:
        super().__init__(coordinator, "health")

    @property
    def available(self) -> bool:
        return self.coordinator.data is not None

    @property
    def native_value(self) -> int | None:
        data = self.coordinator.view()
        return data["health"]["score"] if data else None

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        data = self.coordinator.view()
        if not data:
            return {}
        health = data["health"]
        return {
            "grade": health["grade"],
            "critical": sum(1 for f in health["findings"] if f["level"] == "critical"),
            "warnings": sum(1 for f in health["findings"] if f["level"] == "warning"),
            "findings": health["findings"],
        }


class BackplanePortSensor(BackplaneEntity, SensorEntity):
    """Per-port receive / transmit rate or utilisation (disabled by default)."""

    _attr_entity_registry_enabled_default = False
    _attr_state_class = SensorStateClass.MEASUREMENT

    def __init__(self, coordinator: BackplaneCoordinator, index: int, name: str, kind: str) -> None:
        super().__init__(coordinator, f"port_{index}_{kind}")
        self._index = index
        self._kind = kind
        self._attr_translation_key = f"port_{kind}"
        self._attr_translation_placeholders = {"port": name}
        if kind == "util":
            self._attr_native_unit_of_measurement = PERCENTAGE
            self._attr_suggested_display_precision = 1
            self._attr_icon = "mdi:gauge"
        else:
            self._attr_native_unit_of_measurement = UnitOfDataRate.MEGABITS_PER_SECOND
            self._attr_device_class = SensorDeviceClass.DATA_RATE
            self._attr_suggested_display_precision = 2

    def _port(self) -> dict | None:
        for port in (self.coordinator.data or {}).get("ports", []):
            if port["i"] == self._index:
                return port
        return None

    @property
    def native_value(self) -> float | None:
        port = self._port()
        if port is None:
            return None
        if self._kind == "util":
            return port.get("u", 0.0) if port["up"] else 0.0
        return _mbit(port["in"] if self._kind == "rx" else port["out"])


class BackplaneSfpSensor(BackplaneEntity, SensorEntity):
    """Transceiver temperature and optical levels of one SFP port."""

    _attr_state_class = SensorStateClass.MEASUREMENT
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_suggested_display_precision = 1

    def __init__(self, coordinator: BackplaneCoordinator, index: int, name: str, kind: str) -> None:
        super().__init__(coordinator, f"port_{index}_sfp_{kind}")
        self._index = index
        self._kind = kind
        self._attr_translation_key = {"t": "sfp_temp", "tx": "sfp_tx", "rx": "sfp_rx"}[kind]
        self._attr_translation_placeholders = {"port": name}
        if kind == "t":
            self._attr_device_class = SensorDeviceClass.TEMPERATURE
            self._attr_native_unit_of_measurement = UnitOfTemperature.CELSIUS
        else:
            self._attr_device_class = SensorDeviceClass.SIGNAL_STRENGTH
            self._attr_native_unit_of_measurement = SIGNAL_STRENGTH_DECIBELS_MILLIWATT

    @property
    def native_value(self) -> float | None:
        for port in (self.coordinator.data or {}).get("ports", []):
            if port["i"] == self._index:
                return (port.get("sfp") or {}).get(self._kind)
        return None
