import { z } from "zod";

/**
 * 为了匹配 rust 端的 serde，这里我们统一采用 snake_case。
 *
 * `get_config` 是容错读取：任一配置单元都可能为 null（旧固件没上报、读数非法
 * 或超出可写范围）。读回 schema 只校验类型与有限性；写入校验使用 *Draft
 * schema，两者不能混用。
 */

export const motorState = z.enum([
  "Initialization",
  "Calibration",
  "CurrentControl",
  "SpeedControl",
  "PositionControl",
  "Ready",
  "Fault",
  "Unknown",
]);

export type MotorState = z.infer<typeof motorState>;

/** 处于闭环运行中（可执行 set_speed/set_position/set_current/stop）的状态 */
export const RUNNING_STATES: MotorState[] = [
  "CurrentControl",
  "SpeedControl",
  "PositionControl",
];

export const positionPID = z.object({
  kp: z.number().finite(),
  ki: z.number().finite(),
  kd: z.number().finite(),
  output_max: z.number().finite(),
});

export type PositionPID = z.infer<typeof positionPID>;

export const speedPI = z.object({
  kp: z.number().finite(),
  ki: z.number().finite(),
  output_max: z.number().finite(),
});

export type SpeedPI = z.infer<typeof speedPI>;

/** 电流环 d/q 轴独立增益（一个写入单元）。 */
export const currentPiConfig = z.object({
  d_kp: z.number().finite(),
  d_ki: z.number().finite(),
  q_kp: z.number().finite(),
  q_ki: z.number().finite(),
});

export type CurrentPiConfig = z.infer<typeof currentPiConfig>;

/** 母线上下电阈值（V），上电阈值必须大于掉电阈值。 */
export const busThresholds = z.object({
  on: z.number().finite(),
  off: z.number().finite(),
});

export type BusThresholds = z.infer<typeof busThresholds>;

/** 运行电流环截止频率随电角频率变化的两个端点（Hz）。 */
export const currentFilterCurve = z.object({
  low_ehz: z.number().finite(),
  low_cutoff: z.number().finite(),
  high_ehz: z.number().finite(),
  high_cutoff: z.number().finite(),
});

export type CurrentFilterCurve = z.infer<typeof currentFilterCurve>;

/** 编码器非线性辨识的 I/F 强拖参数。 */
export const encoderDragConfig = z.object({
  rpm: z.number().finite(),
  current: z.number().finite(),
});

export type EncoderDragConfig = z.infer<typeof encoderDragConfig>;

/** 齿槽补偿表状态；`valid` 表示表与当前编码器基准匹配。 */
export const coggingState = z.object({
  valid: z.boolean(),
  enabled: z.boolean(),
});

export type CoggingState = z.infer<typeof coggingState>;

/** 电气参数由校准识别，只读；flux_speed 是独立的可写辨识机械速度。 */
export const motorElectricalConfig = z.object({
  rs: z.number().finite(),
  ld: z.number().finite(),
  lq: z.number().finite(),
  flux: z.number().finite().nonnegative(),
});

export type MotorElectricalConfig = z.infer<typeof motorElectricalConfig>;

/** 可写入的方向；读回允许 None */
export const ENCODER_DIRECTIONS = ["CW", "CCW"] as const;
export type WritableEncoderDirection = (typeof ENCODER_DIRECTIONS)[number];

const encoderDirection = z.enum(["CW", "CCW", "None"]);
export type EncoderDirection = z.infer<typeof encoderDirection>;

/** 可写入的编码器类型；读回允许 None / Unknown */
export const ENCODER_TYPES = [
  "AS5600",
  "MT6701_IIC",
  "MT6701_SPI",
  "AS5047P",
] as const;
export type WritableEncoderType = (typeof ENCODER_TYPES)[number];

const encoderType = z.enum([
  "AS5600",
  "MT6701_IIC",
  "MT6701_SPI",
  "AS5047P",
  "None",
  "Unknown",
]);
export type EncoderType = z.infer<typeof encoderType>;

export const encoderConfig = z.object({
  // 未配置时读回 0，写入范围 1..255
  pole_pairs: z.number().int().min(0).max(4294967295),
  encoder_direction: encoderDirection,
  encoder_offset: z.number().finite(),
  encoder_type: encoderType,
});

export type EncoderConfig = z.infer<typeof encoderConfig>;

/** 读回 HFI 配置：值可能超出可写范围，因此只校验有限性。 */
export const hfiConfigSchema = z.object({
  voltage: z.number().finite(),
  current_filter: z.number().finite(),
  kp: z.number().finite(),
  ki: z.number().finite(),
  speed_filter: z.number().finite(),
});

export type HfiConfig = z.infer<typeof hfiConfigSchema>;

/** 写入 HFI 的固件范围校验。 */
export const hfiConfigDraft = z.object({
  voltage: z.number().finite().nonnegative(),
  current_filter: z.number().finite().positive().lte(2000),
  kp: z.number().finite().positive(),
  ki: z.number().finite().positive(),
  speed_filter: z.number().finite().positive().lt(2500),
});

export const observerFluxSchema = z.object({
  gamma: z.number().finite(),
  kp: z.number().finite(),
  ki: z.number().finite(),
});

export type ObserverFluxConfig = z.infer<typeof observerFluxSchema>;

export const observerFluxDraft = z.object({
  gamma: z.number().finite().positive().max(1e12),
  kp: z.number().finite().positive().max(1e6),
  ki: z.number().finite().positive().max(1e8),
});

export const transitionSchema = z.object({
  low: z.number().finite(),
  high: z.number().finite(),
});

export type TransitionConfig = z.infer<typeof transitionSchema>;

export const transitionDraft = transitionSchema.refine(
  ({ low, high }) => low >= 0 && low < high && high <= 1e6,
  "过渡区必须满足 0 ≤ low < high ≤ 1000000",
);

/** 写入母线阈值的固件范围校验。 */
export const busThresholdsDraft = busThresholds.refine(
  ({ on, off }) => off > 0 && on > off,
  "母线阈值必须满足 0 < 掉电阈值 < 上电阈值",
);

/** 写入运行电流环滤波曲线的固件范围校验。 */
export const currentFilterCurveDraft = currentFilterCurve.refine(
  ({ low_ehz, low_cutoff, high_ehz, high_cutoff }) =>
    low_ehz >= 0 &&
    high_ehz > low_ehz &&
    low_cutoff > 0 &&
    high_cutoff >= low_cutoff &&
    Number.isFinite(Math.fround(2 * Math.PI) * Math.fround(high_cutoff)),
  "电流环滤波曲线必须满足 0 ≤ low_ehz < high_ehz、0 < low_cutoff ≤ high_cutoff，且系数不得溢出",
);

/** 写入编码器强拖参数的固件范围校验。 */
export const encoderDragDraft = encoderDragConfig.refine(
  ({ rpm, current }) => rpm > 0 && rpm <= 3000 && current > 0,
  "强拖转速必须位于 (0, 3000] rpm，强拖电流必须为正",
);

/** 无感接入模式；control 为固件预留，当前始终返回 unsupported。 */
export const sensorlessMode = z.enum(["disabled", "bypass", "control"]);
export type SensorlessMode = z.infer<typeof sensorlessMode>;

export const SENSORLESS_MODE_LABELS: Record<SensorlessMode, string> = {
  disabled: "失能（编码器直通）",
  bypass: "旁路（观测 + 编码器闭环）",
  control: "无感闭环（固件预留）",
};

export const motorDiagnosticsSchema = z.object({
  sessionId: z.string(),
  sensorlessState: z.number().int().min(0).max(4).nullable(),
});
export type MotorDiagnostics = z.infer<typeof motorDiagnosticsSchema>;

export const SENSORLESS_STATE_LABELS = [
  "失能直通",
  "旁路启动",
  "旁路观测",
  "注入电压受限",
  "观测无效",
] as const;

/** 单个可写单元的读回能力；与 Rust `Capabilities` 键一致。 */
export const capabilitySchema = z.object({
  available: z.boolean(),
  writable: z.boolean(),
  reason: z.string().nullable(),
});
export type Capability = z.infer<typeof capabilitySchema>;

export const capabilitiesSchema = z.object({
  position_pid: capabilitySchema,
  speed_pi: capabilitySchema,
  current_pi: capabilitySchema,
  speed_sweep_current: capabilitySchema,
  flux_speed: capabilitySchema,
  speed_filter: capabilitySchema,
  current_filter: capabilitySchema,
  current_limit: capabilitySchema,
  bus_thresholds: capabilitySchema,
  current_bandwidth: capabilitySchema,
  speed_bandwidth: capabilitySchema,
  current_curve: capabilitySchema,
  motor_id: capabilitySchema,
  encoder_config: capabilitySchema,
  encoder_voltage: capabilitySchema,
  encoder_drag: capabilitySchema,
  hfi: capabilitySchema,
  observer_flux: capabilitySchema,
  transition: capabilitySchema,
  cogging: capabilitySchema,
});
export type Capabilities = z.infer<typeof capabilitiesSchema>;

export const configIssueSchema = z.object({
  unit: z.string(),
  field: z.string(),
  kind: z.enum(["Missing", "Malformed", "OutOfRange"]),
  message: z.string(),
});
export type ConfigIssue = z.infer<typeof configIssueSchema>;

export const motorConfigSchema = z.object({
  state: motorState.nullable(),
  id: z.number().int().min(0).max(4294967295).nullable(),
  current_limit: z.number().finite().nullable(),
  bus_thresholds: busThresholds.nullable(),
  electrical: motorElectricalConfig.nullable(),
  flux_speed: z.number().finite().nullable(),
  position_pid: positionPID.nullable(),
  speed_pi: speedPI.nullable(),
  current_pi: currentPiConfig.nullable(),
  current_bandwidth: z.number().finite().nullable(),
  speed_bandwidth: z.number().finite().nullable(),
  current_curve: currentFilterCurve.nullable(),
  speed_sweep_current: z.number().finite().nullable(),
  speed_filter: z.number().finite().nullable(),
  current_filter: z.number().finite().nullable(),
  encoder_config: encoderConfig.nullable(),
  encoder_voltage: z.number().finite().nullable(),
  encoder_drag: encoderDragConfig.nullable(),
  hfi: hfiConfigSchema.nullable(),
  observer_flux: observerFluxSchema.nullable(),
  transition: transitionSchema.nullable(),
  cogging: coggingState.nullable(),
  issues: z.array(configIssueSchema),
  capabilities: capabilitiesSchema,
});

export type MotorConfig = z.infer<typeof motorConfigSchema>;
