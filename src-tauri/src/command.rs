use crate::config_parser::{EncoderDirection, EncoderType};
use serde::{Deserialize, Serialize};
use strum_macros::{Display, EnumString};

/// GPMD_Code `motor_t::state_t` 的上位机映射。
///
/// 序列化字符串与固件 `get_motor_state_name` 输出一致；未知编号映射为 `Unknown`。
#[derive(Debug, Clone, Copy, Eq, PartialEq, EnumString, Display, Serialize, Deserialize)]
pub enum MotorState {
    Initialization,
    Calibration,
    CurrentControl,
    SpeedControl,
    PositionControl,
    Ready,
    Fault,
    Unknown,
}

impl MotorState {
    /// 配置写命令仅允许在 `Ready` 状态执行（固件要求）。
    pub fn allows_config(&self) -> bool {
        matches!(self, MotorState::Ready)
    }

    /// 运行/停机命令允许在 `Ready` 或任一闭环控制状态下执行。
    pub fn allows_run_command(&self) -> bool {
        matches!(
            self,
            MotorState::Ready
                | MotorState::CurrentControl
                | MotorState::SpeedControl
                | MotorState::PositionControl
        )
    }

    /// 校准启动仅允许在 `Ready` 状态执行。
    pub fn allows_calibration(&self) -> bool {
        matches!(self, MotorState::Ready)
    }

    /// 清除故障仅允许在 `Fault` 状态执行。
    pub fn allows_clear_fault(&self) -> bool {
        matches!(self, MotorState::Fault)
    }
}

/// 无感接入模式。`Control` 是固件预留项，当前始终返回 `error unsupported`。
#[derive(Debug, Clone, Copy, PartialEq, Eq, EnumString, Display, Serialize, Deserialize)]
#[strum(serialize_all = "lowercase")]
#[serde(rename_all = "lowercase")]
pub enum SensorlessMode {
    Disabled,
    Bypass,
    Control,
}

impl SensorlessMode {
    pub fn command_name(self) -> &'static str {
        match self {
            SensorlessMode::Disabled => "disabled",
            SensorlessMode::Bypass => "bypass",
            SensorlessMode::Control => "control",
        }
    }

    /// 失能任意连接状态均可请求；旁路只允许在闭环控制状态下请求，
    /// 另需注入电压大于零（由固件判定）；`Control` 当前不可用。
    pub fn allows_set(self, state: &MotorState) -> bool {
        match self {
            SensorlessMode::Disabled => true,
            SensorlessMode::Bypass => matches!(
                state,
                MotorState::CurrentControl | MotorState::SpeedControl | MotorState::PositionControl
            ),
            SensorlessMode::Control => false,
        }
    }
}

/// 进入闭环或停机/清故障的运行命令。
pub enum MotorRunCommand {
    SetSpeed(f32),
    SetPosition(f32),
    SetCurrent(f32),
    Stop,
    ClearFault,
}

impl MotorRunCommand {
    /// 返回带 CRLF 的命令行；状态不允许或参数非有限值时返回 `None`。
    pub fn to_string(&self, state: &MotorState) -> Option<String> {
        match self {
            MotorRunCommand::SetSpeed(speed) => (state.allows_run_command() && speed.is_finite())
                .then(|| format!("set_speed {speed}\r\n")),
            MotorRunCommand::SetPosition(position) => (state.allows_run_command()
                && position.is_finite())
            .then(|| format!("set_position {position}\r\n")),
            MotorRunCommand::SetCurrent(current) => (state.allows_run_command()
                && current.is_finite())
            .then(|| format!("set_current {current}\r\n")),
            MotorRunCommand::Stop => state.allows_run_command().then(|| "stop\r\n".to_string()),
            MotorRunCommand::ClearFault => state
                .allows_clear_fault()
                .then(|| "clear_fault\r\n".to_string()),
        }
    }
}

/// 无感模式切换是带 ack 的运行命令，没有持久化配置。
pub enum MotorSensorlessCommand {
    SetMode(SensorlessMode),
}

impl MotorSensorlessCommand {
    pub fn to_string(&self, state: &MotorState) -> Option<String> {
        let MotorSensorlessCommand::SetMode(mode) = self;
        mode.allows_set(state)
            .then(|| format!("set sensorless mode {}\r\n", mode.command_name()))
    }
}

/// 固件标准帧电机驱动 ID 上限（`motor.hpp` `k_max_id = 0x7FF`）。
///
/// CLI 的 `config_id` 按 uint32 解析参数，但 `motor_t::set_id` 拒绝大于该值的 ID，
/// 因此写命令必须在此范围内；读回（`get_config` 的 `id`）仍是完整 uint32。
pub const MAX_MOTOR_ID: u32 = 0x7FF;

/// 配置写命令；固件自身保存配置到 Flash。
#[derive(Debug)]
pub enum MotorConfigCommand {
    ConfigPositionPid {
        kp: f32,
        ki: f32,
        kd: f32,
        output_max: f32,
    },
    ConfigSpeedPi {
        kp: f32,
        ki: f32,
        output_max: f32,
    },
    ConfigSpeedSweepCurrent(f32),
    ConfigCurrentLimit(f32),
    ConfigBusThresholds {
        on: f32,
        off: f32,
    },
    ConfigCurrentPi {
        d_kp: f32,
        d_ki: f32,
        q_kp: f32,
        q_ki: f32,
    },
    ConfigCurrentCurve {
        low_ehz: f32,
        low_cutoff: f32,
        high_ehz: f32,
        high_cutoff: f32,
    },
    ConfigCurrentBandwidth(f32),
    ConfigSpeedBandwidth(f32),
    ConfigEncoder {
        pole_pairs: u32,
        encoder_direction: EncoderDirection,
        encoder_offset: f32,
        encoder_type: EncoderType,
    },
    ConfigEncoderVoltage(f32),
    ConfigEncoderDrag {
        rpm: f32,
        current: f32,
    },
    ConfigId(u32),
    ConfigFluxSpeed(f32),
    ConfigSpeedFilter(f32),
    ConfigCurrentFilter(f32),
    ConfigHfi {
        voltage: f32,
        current_filter: f32,
        kp: f32,
        ki: f32,
        speed_filter: f32,
    },
    ConfigObserverFlux {
        gamma: f32,
        kp: f32,
        ki: f32,
    },
    ConfigObserverTransition {
        low: f32,
        high: f32,
    },
    ConfigCogging(bool),
    ClearCogging,
}

impl MotorConfigCommand {
    /// 返回带 CRLF 的命令行；状态不是 `Ready` 或参数超出固件可写范围时返回 `None`。
    ///
    /// 浮点参数要求有限值；`ConfigId` 要求 ≤ [`MAX_MOTOR_ID`]；`pole_pairs` 要求
    /// 1..=255；方向与类型必须是固件 `config_encoder` 接受的取值（`None`/`Unknown` 不可写）。
    pub fn to_string(&self, state: &MotorState) -> Option<String> {
        if !state.allows_config() {
            return None;
        }
        match self {
            MotorConfigCommand::ConfigPositionPid { kp, ki, kd, output_max } => {
                (kp.is_finite() && ki.is_finite() && kd.is_finite() && output_max.is_finite())
                    .then(|| format!("config_position_pid {kp} {ki} {kd} {output_max}\r\n"))
            }
            MotorConfigCommand::ConfigSpeedPi { kp, ki, output_max } => {
                (kp.is_finite() && ki.is_finite() && output_max.is_finite())
                    .then(|| format!("config_speed_pi {kp} {ki} {output_max}\r\n"))
            }
            MotorConfigCommand::ConfigSpeedSweepCurrent(current) => {
                (current.is_finite() && *current > 0.0)
                    .then(|| format!("config_speed_sweep_current {current}\r\n"))
            }
            MotorConfigCommand::ConfigCurrentLimit(current_limit) => {
                (current_limit.is_finite() && *current_limit > 0.0)
                    .then(|| format!("config_current_limit {current_limit}\r\n"))
            }
            MotorConfigCommand::ConfigBusThresholds { on, off } => {
                (on.is_finite() && off.is_finite() && *off > 0.0 && *on > *off)
                    .then(|| format!("config_bus_thresholds {on} {off}\r\n"))
            }
            MotorConfigCommand::ConfigCurrentPi {
                d_kp,
                d_ki,
                q_kp,
                q_ki,
            } => [d_kp, d_ki, q_kp, q_ki]
                .iter()
                .all(|gain| gain.is_finite() && **gain > 0.0)
                .then(|| format!("config_current_pi {d_kp} {d_ki} {q_kp} {q_ki}\r\n")),
            MotorConfigCommand::ConfigCurrentCurve {
                low_ehz,
                low_cutoff,
                high_ehz,
                high_cutoff,
            } => (low_ehz.is_finite()
                && high_ehz.is_finite()
                && *low_ehz >= 0.0
                && *high_ehz > *low_ehz
                && low_cutoff.is_finite()
                && *low_cutoff > 0.0
                && high_cutoff.is_finite()
                && *high_cutoff >= *low_cutoff
                && (std::f32::consts::TAU * high_cutoff).is_finite())
            .then(|| {
                format!(
                    "config_current_curve {low_ehz} {low_cutoff} {high_ehz} {high_cutoff}\r\n"
                )
            }),
            MotorConfigCommand::ConfigCurrentBandwidth(bandwidth) => {
                (bandwidth.is_finite() && *bandwidth > 0.0 && *bandwidth <= 5000.0)
                    .then(|| format!("config_current_bandwidth {bandwidth}\r\n"))
            }
            MotorConfigCommand::ConfigSpeedBandwidth(bandwidth) => {
                (bandwidth.is_finite() && *bandwidth > 0.0 && *bandwidth <= 100.0)
                    .then(|| format!("config_speed_bandwidth {bandwidth}\r\n"))
            }
            MotorConfigCommand::ConfigEncoder {
                pole_pairs,
                encoder_direction,
                encoder_offset,
                encoder_type,
            } => ((1..=255).contains(pole_pairs)
                && encoder_direction.is_writable()
                && encoder_type.is_writable()
                && encoder_offset.is_finite())
            .then(|| {
                format!(
                    "config_encoder {pole_pairs} {encoder_direction} {encoder_offset} {encoder_type}\r\n"
                )
            }),
            MotorConfigCommand::ConfigEncoderVoltage(voltage) => {
                (voltage.is_finite() && *voltage > 0.0)
                    .then(|| format!("config_encoder_voltage {voltage}\r\n"))
            }
            MotorConfigCommand::ConfigEncoderDrag { rpm, current } => (rpm.is_finite()
                && *rpm > 0.0
                && *rpm <= 3000.0
                && current.is_finite()
                && *current > 0.0)
                .then(|| format!("config_encoder_drag {rpm} {current}\r\n")),
            MotorConfigCommand::ConfigId(id) => {
                (*id <= MAX_MOTOR_ID).then(|| format!("config_id {id}\r\n"))
            }
            MotorConfigCommand::ConfigFluxSpeed(speed) =>
                (speed.is_finite() && (100.0..=3000.0).contains(speed))
                    .then(|| format!("config_flux_speed {speed}\r\n")),
            MotorConfigCommand::ConfigSpeedFilter(frequency) => valid_filter(*frequency)
                .then(|| format!("config_speed_filter {frequency}\r\n")),
            MotorConfigCommand::ConfigCurrentFilter(frequency) => valid_filter(*frequency)
                .then(|| format!("config_current_filter {frequency}\r\n")),
            MotorConfigCommand::ConfigHfi { voltage, current_filter, kp, ki, speed_filter } =>
                (voltage.is_finite() && *voltage >= 0.0 && positive(*kp) && positive(*ki)
                    && positive(*current_filter) && *current_filter <= 2000.0
                    && positive(*speed_filter) && *speed_filter < 2500.0)
                    .then(|| format!("config_hfi {voltage} {current_filter} {kp} {ki} {speed_filter}\r\n")),
            MotorConfigCommand::ConfigObserverFlux { gamma, kp, ki } =>
                (positive(*gamma) && *gamma <= 1.0e12 && positive(*kp) && *kp <= 1.0e6
                    && positive(*ki) && *ki <= 1.0e8)
                    .then(|| format!("config_observer_flux {gamma} {kp} {ki}\r\n")),
            MotorConfigCommand::ConfigObserverTransition { low, high } =>
                (low.is_finite() && high.is_finite() && *low >= 0.0 && *high > *low && *high <= 1.0e6)
                    .then(|| format!("config_observer_transition {low} {high}\r\n")),
            MotorConfigCommand::ConfigCogging(enabled) =>
                Some(format!("config_cogging {}\r\n", u8::from(*enabled))),
            MotorConfigCommand::ClearCogging => Some("clear_cogging\r\n".to_string()),
        }
    }
}

fn positive(value: f32) -> bool {
    value.is_finite() && value > 0.0
}

pub(crate) fn valid_filter(frequency: f32) -> bool {
    positive(frequency) && (std::f32::consts::TAU * frequency).is_finite()
}

/// 校准选择位：1 电机参数、2 速度环、4 编码器、8 齿槽补偿。
pub const CALIBRATION_ALL: u8 = 15;

pub enum MotorCalibrationCommand {
    Calibration(u8),
}

impl MotorCalibrationCommand {
    /// 返回带 CRLF 的命令行；仅 `Ready` 状态且选择位 1..=15 时可启动校准。
    pub fn to_string(&self, state: &MotorState) -> Option<String> {
        let MotorCalibrationCommand::Calibration(selection) = self;
        (state.allows_calibration() && (1..=CALIBRATION_ALL).contains(selection))
            .then(|| format!("calibration {selection}\r\n"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn position_pid() -> MotorConfigCommand {
        MotorConfigCommand::ConfigPositionPid {
            kp: 1.0,
            ki: 2.0,
            kd: 0.0,
            output_max: 100.0,
        }
    }

    #[test]
    fn config_commands_require_ready_state() {
        assert!(position_pid().to_string(&MotorState::Ready).is_some());
        for state in [
            MotorState::Initialization,
            MotorState::Calibration,
            MotorState::CurrentControl,
            MotorState::SpeedControl,
            MotorState::PositionControl,
            MotorState::Fault,
            MotorState::Unknown,
        ] {
            assert!(
                position_pid().to_string(&state).is_none(),
                "config allowed in {state:?}"
            );
        }
    }

    #[test]
    fn run_commands_only_in_run_states() {
        let speed = MotorRunCommand::SetSpeed(100.0);
        let stop = MotorRunCommand::Stop;
        for state in [
            MotorState::Ready,
            MotorState::CurrentControl,
            MotorState::SpeedControl,
            MotorState::PositionControl,
        ] {
            assert!(
                speed.to_string(&state).is_some(),
                "speed rejected in {state:?}"
            );
            assert!(
                stop.to_string(&state).is_some(),
                "stop rejected in {state:?}"
            );
        }
        for state in [
            MotorState::Initialization,
            MotorState::Calibration,
            MotorState::Fault,
            MotorState::Unknown,
        ] {
            assert!(
                speed.to_string(&state).is_none(),
                "speed allowed in {state:?}"
            );
            assert!(
                stop.to_string(&state).is_none(),
                "stop allowed in {state:?}"
            );
        }
        assert!(MotorRunCommand::SetSpeed(f32::NAN)
            .to_string(&MotorState::Ready)
            .is_none());
    }

    #[test]
    fn clear_fault_only_from_fault() {
        let clear = MotorRunCommand::ClearFault;
        assert!(clear.to_string(&MotorState::Fault).is_some());
        for state in [
            MotorState::Ready,
            MotorState::Initialization,
            MotorState::Calibration,
            MotorState::CurrentControl,
            MotorState::SpeedControl,
            MotorState::PositionControl,
            MotorState::Unknown,
        ] {
            assert!(
                clear.to_string(&state).is_none(),
                "clear_fault allowed in {state:?}"
            );
        }
    }

    #[test]
    fn sensorless_mode_matches_firmware_state_gates() {
        assert_eq!(
            MotorSensorlessCommand::SetMode(SensorlessMode::Disabled)
                .to_string(&MotorState::Fault)
                .as_deref(),
            Some("set sensorless mode disabled\r\n")
        );
        for state in [
            MotorState::CurrentControl,
            MotorState::SpeedControl,
            MotorState::PositionControl,
        ] {
            assert!(MotorSensorlessCommand::SetMode(SensorlessMode::Bypass)
                .to_string(&state)
                .is_some());
        }
        for state in [
            MotorState::Ready,
            MotorState::Calibration,
            MotorState::Fault,
        ] {
            assert!(MotorSensorlessCommand::SetMode(SensorlessMode::Bypass)
                .to_string(&state)
                .is_none());
        }
        for state in [MotorState::Ready, MotorState::SpeedControl] {
            assert!(MotorSensorlessCommand::SetMode(SensorlessMode::Control)
                .to_string(&state)
                .is_none());
        }
    }

    #[test]
    fn calibration_requires_ready_and_nonzero_mask() {
        for mask in [1, 4, 8, 12, CALIBRATION_ALL] {
            assert!(MotorCalibrationCommand::Calibration(mask)
                .to_string(&MotorState::Ready)
                .is_some());
        }
        for mask in [0, 16, 255] {
            assert!(MotorCalibrationCommand::Calibration(mask)
                .to_string(&MotorState::Ready)
                .is_none());
        }
        assert!(MotorCalibrationCommand::Calibration(CALIBRATION_ALL)
            .to_string(&MotorState::SpeedControl)
            .is_none());
    }

    #[test]
    fn encoder_write_rejects_unwritable_values() {
        let cmd = |pole_pairs, direction, offset, encoder_type| MotorConfigCommand::ConfigEncoder {
            pole_pairs,
            encoder_direction: direction,
            encoder_offset: offset,
            encoder_type,
        };
        assert!(cmd(7, EncoderDirection::CCW, 1.6, EncoderType::MT6701SPI)
            .to_string(&MotorState::Ready)
            .is_some());
        assert!(cmd(0, EncoderDirection::CW, 0.0, EncoderType::AS5600)
            .to_string(&MotorState::Ready)
            .is_none());
        assert!(cmd(256, EncoderDirection::CW, 0.0, EncoderType::AS5600)
            .to_string(&MotorState::Ready)
            .is_none());
        assert!(cmd(7, EncoderDirection::None, 0.0, EncoderType::AS5600)
            .to_string(&MotorState::Ready)
            .is_none());
        assert!(cmd(7, EncoderDirection::CW, 0.0, EncoderType::None)
            .to_string(&MotorState::Ready)
            .is_none());
        assert!(cmd(7, EncoderDirection::CW, f32::NAN, EncoderType::AS5600)
            .to_string(&MotorState::Ready)
            .is_none());
    }

    #[test]
    fn config_id_write_respects_firmware_max() {
        for id in [0, 1, MAX_MOTOR_ID] {
            assert!(MotorConfigCommand::ConfigId(id)
                .to_string(&MotorState::Ready)
                .is_some());
        }
        for id in [MAX_MOTOR_ID + 1, 0x800, u32::MAX] {
            assert!(MotorConfigCommand::ConfigId(id)
                .to_string(&MotorState::Ready)
                .is_none());
        }
    }

    #[test]
    fn new_numeric_commands_format_expected_wire_text() {
        assert_eq!(
            MotorConfigCommand::ConfigBusThresholds { on: 8.0, off: 6.0 }
                .to_string(&MotorState::Ready)
                .as_deref(),
            Some("config_bus_thresholds 8 6\r\n")
        );
        assert_eq!(
            MotorConfigCommand::ConfigCurrentCurve {
                low_ehz: 0.0,
                low_cutoff: 200.0,
                high_ehz: 100.0,
                high_cutoff: 1000.0,
            }
            .to_string(&MotorState::Ready)
            .as_deref(),
            Some("config_current_curve 0 200 100 1000\r\n")
        );
        assert_eq!(
            MotorConfigCommand::ConfigCurrentBandwidth(150.0)
                .to_string(&MotorState::Ready)
                .as_deref(),
            Some("config_current_bandwidth 150\r\n")
        );
        assert_eq!(
            MotorConfigCommand::ConfigSpeedBandwidth(2.0)
                .to_string(&MotorState::Ready)
                .as_deref(),
            Some("config_speed_bandwidth 2\r\n")
        );
        assert_eq!(
            MotorConfigCommand::ConfigEncoderVoltage(1.0)
                .to_string(&MotorState::Ready)
                .as_deref(),
            Some("config_encoder_voltage 1\r\n")
        );
        assert_eq!(
            MotorConfigCommand::ConfigEncoderDrag {
                rpm: 120.0,
                current: 0.5
            }
            .to_string(&MotorState::Ready)
            .as_deref(),
            Some("config_encoder_drag 120 0.5\r\n")
        );
        assert_eq!(
            MotorConfigCommand::ConfigCogging(true)
                .to_string(&MotorState::Ready)
                .as_deref(),
            Some("config_cogging 1\r\n")
        );
        assert_eq!(
            MotorConfigCommand::ClearCogging
                .to_string(&MotorState::Ready)
                .as_deref(),
            Some("clear_cogging\r\n")
        );
    }

    #[test]
    fn new_numeric_commands_reject_out_of_range_values() {
        for cmd in [
            MotorConfigCommand::ConfigBusThresholds { on: 6.0, off: 6.0 },
            MotorConfigCommand::ConfigBusThresholds { on: 8.0, off: 0.0 },
            MotorConfigCommand::ConfigCurrentCurve {
                low_ehz: 10.0,
                low_cutoff: 200.0,
                high_ehz: 10.0,
                high_cutoff: 1000.0,
            },
            MotorConfigCommand::ConfigCurrentCurve {
                low_ehz: 0.0,
                low_cutoff: 1000.0,
                high_ehz: 100.0,
                high_cutoff: 200.0,
            },
            MotorConfigCommand::ConfigCurrentBandwidth(0.0),
            MotorConfigCommand::ConfigCurrentBandwidth(5001.0),
            MotorConfigCommand::ConfigSpeedBandwidth(101.0),
            MotorConfigCommand::ConfigEncoderVoltage(0.0),
            MotorConfigCommand::ConfigEncoderDrag {
                rpm: 0.0,
                current: 0.5,
            },
            MotorConfigCommand::ConfigEncoderDrag {
                rpm: 3001.0,
                current: 0.5,
            },
            MotorConfigCommand::ConfigEncoderDrag {
                rpm: 120.0,
                current: 0.0,
            },
        ] {
            assert!(cmd.to_string(&MotorState::Ready).is_none(), "{cmd:?}");
        }
    }
}
