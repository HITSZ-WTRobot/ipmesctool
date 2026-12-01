import { atom, useAtom, useAtomValue } from "jotai";
import { ENCODER_DIRECTIONS, ENCODER_TYPES } from "@/motor.ts";
import type {
  EncoderConfig as EncoderConfigType,
  WritableEncoderDirection,
  WritableEncoderType,
} from "@/motor.ts";
import { useCallback, useEffect, useState } from "react";
import { motorConfigAtom, motorStateAtom } from "@/stores/motor.ts";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card.tsx";
import { Button } from "@/components/ui/button.tsx";
import { RefreshCcw, Save } from "lucide-react";
import { toast } from "sonner";
import { ButtonGroup, ButtonGroupText } from "@/components/ui/button-group.tsx";
import { Label } from "@/components/ui/label.tsx";
import { Input } from "@/components/ui/input.tsx";
import { deg2rad, rad2deg, setPartValue } from "@/lib/utils.ts";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { AngleUnit, useAngleConverter } from "@/components/unit.tsx";
import { useDegAtom } from "@/stores/angle.ts";
import { UnavailableConfigCard } from "@/components/config-unavailable-card";
import { FirmwareConfigCard } from "@/components/firmware-config-card";
import { encoderDragDraft, motorConfigSchema } from "@/motor.ts";
import { invoke } from "@tauri-apps/api/core";

const encoderConfigAtom = atom<EncoderConfigType | null>(null);

export default function EncoderConfig() {
  const [encoderConfig, setEncoderConfig] = useAtom(encoderConfigAtom);
  const [motorConfig, setMotorConfig] = useAtom(motorConfigAtom);
  const useDeg = useAtomValue(useDegAtom);
  const state = useAtomValue(motorStateAtom);
  const ready = state === "Ready";
  const [coggingPending, setCoggingPending] = useState(false);

  const runCoggingAction = async (action: "enable" | "disable" | "clear") => {
    setCoggingPending(true);
    try {
      if (action === "clear") await invoke("clear_motor_cogging");
      else await invoke("config_motor_cogging", { enabled: action === "enable" });
      setMotorConfig(motorConfigSchema.parse(await invoke("get_motor_config")));
    } catch (e) {
      toast.error(`齿槽补偿操作失败: ${e}`);
    } finally {
      setCoggingPending(false);
    }
  };

  const refresh = useCallback(() => {
    const saved = motorConfig?.encoder_config;
    if (!saved) {
      setEncoderConfig(null);
      return;
    }
    // 读取 encoder config，角度按当前显示单位换算
    setEncoderConfig({
      ...saved,
      encoder_offset: useDeg ? rad2deg(saved.encoder_offset) : saved.encoder_offset,
    });
  }, [motorConfig, setEncoderConfig, useDeg]);

  useEffect(() => {
    if (motorConfig) {
      refresh();
    }
  }, [motorConfig, refresh]);

  useAngleConverter({
    value: encoderConfig?.encoder_offset ?? 0,
    setValue: (v: number) =>
      encoderConfig &&
      setPartValue(setEncoderConfig, encoderConfig, "encoder_offset", v),
  });

  if (!motorConfig) {
    return <div>电机配置未加载</div>;
  }
  if (!encoderConfig) {
    return (
      <div className="w-full p-4">
        <UnavailableConfigCard
          name="编码器配置"
          reason={motorConfig.capabilities.encoder_config.reason}
        />
      </div>
    );
  }

  const save = async () => {
    const polePairs = encoderConfig.pole_pairs;
    if (!Number.isInteger(polePairs) || polePairs < 1 || polePairs > 255) {
      toast.error("极对数必须为 1..255 的整数");
      return;
    }
    if (
      encoderConfig.encoder_direction !== "CW" &&
      encoderConfig.encoder_direction !== "CCW"
    ) {
      toast.error("请选择编码器方向 (CW/CCW)");
      return;
    }
    if (!(ENCODER_TYPES as readonly string[]).includes(encoderConfig.encoder_type)) {
      toast.error("请选择编码器类型");
      return;
    }
    const encoderOffset = useDeg
      ? deg2rad(encoderConfig.encoder_offset)
      : encoderConfig.encoder_offset;
    if (!Number.isFinite(encoderOffset)) {
      toast.error("偏移量必须为有限数值");
      return;
    }
    try {
      await invoke("config_motor_encoder", {
        polePairs,
        encoderOffset,
        encoderDirection: encoderConfig.encoder_direction,
        encoderType: encoderConfig.encoder_type,
      });
      setPartValue(setMotorConfig, motorConfig, "encoder_config", {
        pole_pairs: polePairs,
        encoder_offset: encoderOffset,
        encoder_direction: encoderConfig.encoder_direction,
        encoder_type: encoderConfig.encoder_type,
      });
    } catch (e) {
      toast.error(`保存失败, e: ${e}`);
    }
  };

  return (
    <div className="w-full p-4 space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">编码器配置</CardTitle>
          <CardAction>
            <Button variant="ghost" size="icon-sm" onClick={() => refresh()}>
              <RefreshCcw />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={save}
              disabled={!ready}
            >
              <Save />
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="text-sm flex flex-col gap-2">
          <ButtonGroup className="w-full">
            <ButtonGroupText asChild>
              <Label className="w-28" htmlFor="PolePairs">
                极对数
              </Label>
            </ButtonGroupText>
            <Input
              id="PolePairs"
              type="number"
              min={1}
              max={255}
              value={encoderConfig.pole_pairs}
              disabled={!ready}
              onChange={(e) =>
                setPartValue(
                  setEncoderConfig,
                  encoderConfig,
                  "pole_pairs",
                  e.target.valueAsNumber,
                )
              }
            />
          </ButtonGroup>
          <ButtonGroup className="w-full">
            <ButtonGroupText asChild>
              <Label className="w-28">方向</Label>
            </ButtonGroupText>
            <Select
              value={encoderConfig.encoder_direction}
              disabled={!ready}
              onValueChange={(v) =>
                setPartValue(
                  setEncoderConfig,
                  encoderConfig,
                  "encoder_direction",
                  v as WritableEncoderDirection,
                )
              }
            >
              <SelectTrigger className="flex-1">
                <SelectValue placeholder="select encoder direction" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {ENCODER_DIRECTIONS.map((d) => (
                    <SelectItem value={d} key={d}>
                      {d === "CW" ? "CW (+1)" : "CCW (-1)"}
                    </SelectItem>
                  ))}
                  {encoderConfig.encoder_direction === "None" && (
                    <SelectItem value="None" disabled>
                      未配置 (None)
                    </SelectItem>
                  )}
                </SelectGroup>
              </SelectContent>
            </Select>
          </ButtonGroup>
          <ButtonGroup className="w-full">
            <ButtonGroupText asChild>
              <Label className="w-28" htmlFor="Offset">
                偏移 <AngleUnit />
              </Label>
            </ButtonGroupText>
            <Input
              id="Offset"
              type="number"
              value={encoderConfig.encoder_offset}
              disabled={!ready}
              onChange={(e) =>
                setPartValue(
                  setEncoderConfig,
                  encoderConfig,
                  "encoder_offset",
                  e.target.valueAsNumber,
                )
              }
            />
          </ButtonGroup>
          <ButtonGroup className="w-full">
            <ButtonGroupText asChild>
              <Label className="w-28">编码器类型</Label>
            </ButtonGroupText>
            <Select
              value={encoderConfig.encoder_type}
              disabled={!ready}
              onValueChange={(v) =>
                setPartValue(
                  setEncoderConfig,
                  encoderConfig,
                  "encoder_type",
                  v as WritableEncoderType,
                )
              }
            >
              <SelectTrigger className="flex-1">
                <SelectValue placeholder="select encoder type" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {ENCODER_TYPES.map((t) => (
                    <SelectItem value={t} key={t}>
                      {t}
                    </SelectItem>
                  ))}
                  {(encoderConfig.encoder_type === "None" ||
                    encoderConfig.encoder_type === "Unknown") && (
                    <SelectItem value={encoderConfig.encoder_type} disabled>
                      未配置 ({encoderConfig.encoder_type})
                    </SelectItem>
                  )}
                </SelectGroup>
              </SelectContent>
            </Select>
          </ButtonGroup>
        </CardContent>
      </Card>
      {motorConfig.encoder_voltage != null ? (
        <FirmwareConfigCard
          name="编码器校准拖动电压"
          description="编码器极对数、方向及偏移校准时的 d 轴拖动电压，单位 V，必须为有限正数。仅 Ready，成功写 Flash 并读回。"
          value={{ voltage: motorConfig.encoder_voltage }}
          labels={{ voltage: "拖动电压 (V)" }}
          disabled={!ready}
          command="config_motor_encoder_voltage"
          args={(v) => ({ voltage: v.voltage })}
          validate={(v) =>
            Number.isFinite(v.voltage) && v.voltage > 0
              ? undefined
              : "编码器校准拖动电压必须为有限正数"
          }
        />
      ) : (
        <UnavailableConfigCard name="编码器校准拖动电压" reason={motorConfig.capabilities.encoder_voltage.reason} />
      )}
      {motorConfig.encoder_drag ? (
        <FirmwareConfigCard
          name="编码器非线性辨识强拖"
          description="正反转 I/F 强拖的机械转速幅值范围 (0, 3000] rpm，虚拟 q 轴强拖电流必须为正。校准启动时固件还会检查电流小于过流阈值且电流 PI 可用。仅 Ready，成功写 Flash 并读回。"
          value={{ ...motorConfig.encoder_drag }}
          labels={{ rpm: "强拖转速 (rpm)", current: "强拖电流 (A)" }}
          disabled={!ready}
          command="config_motor_encoder_drag"
          args={(v) => ({ rpm: v.rpm, current: v.current })}
          validate={(v) =>
            encoderDragDraft.safeParse(v).success
              ? undefined
              : "强拖转速必须位于 (0, 3000] rpm，强拖电流必须为正"
          }
        />
      ) : (
        <UnavailableConfigCard name="编码器非线性辨识强拖" reason={motorConfig.capabilities.encoder_drag.reason} />
      )}
      {motorConfig.cogging ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">齿槽补偿</CardTitle>
          </CardHeader>
          <CardContent className="text-sm flex flex-col gap-3">
            <p>
              补偿表：{motorConfig.cogging.valid ? "有效（与当前编码器基准匹配）" : "无效或未生成"}；
              当前补偿：{motorConfig.cogging.enabled ? "已启用" : "已禁用"}。
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                onClick={() => void runCoggingAction("enable")}
                disabled={!ready || coggingPending || !motorConfig.cogging.valid || motorConfig.cogging.enabled}
              >
                启用补偿
              </Button>
              <Button
                variant="outline"
                onClick={() => void runCoggingAction("disable")}
                disabled={!ready || coggingPending || !motorConfig.cogging.enabled}
              >
                禁用补偿
              </Button>
              <Button
                variant="destructive"
                onClick={() => void runCoggingAction("clear")}
                disabled={!ready || coggingPending}
              >
                清除补偿表
              </Button>
            </div>
            <p className="text-muted-foreground">
              启用要求固件已有有效的齿槽表；没有表时固件返回 error table。清除会擦除补偿表与表头。
              写入成功后配置会自动刷新，启用状态保存在 Flash。
            </p>
          </CardContent>
        </Card>
      ) : (
        <UnavailableConfigCard name="齿槽补偿" reason={motorConfig.capabilities.cogging.reason} />
      )}
    </div>
  );
}
