import { useAtom, useAtomValue } from "jotai";
import { motorConfigAtom, motorStateAtom } from "@/stores/motor.ts";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card.tsx";
import { toast } from "sonner";
import { invoke } from "@tauri-apps/api/core";
import { IdInput } from "@/components/id-input.tsx";
import { FirmwareConfigCard } from "@/components/firmware-config-card";
import { UnavailableConfigCard } from "@/components/config-unavailable-card";
import { busThresholdsDraft, motorConfigSchema } from "@/motor";

function ReadOnlyRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="w-full flex flex-row items-center">
      <span className="w-32 text-muted-foreground">{label}</span>
      <span className="font-mono">{value}</span>
    </div>
  );
}

export default function DeviceInfo() {
  const [config, setConfig] = useAtom(motorConfigAtom);
  const state = useAtomValue(motorStateAtom);
  const ready = state === "Ready";

  if (!config) {
    return <div>设备未连接</div>;
  }

  const electrical = config.electrical;

  return (
    <div className="w-full p-4 space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">设备信息</CardTitle>
        </CardHeader>
        <CardContent className="text-sm flex flex-col gap-2">
          {config.id != null && config.capabilities.motor_id.available ? (
            <IdInput
              value={config.id}
              disabled={!ready}
              onChange={async (v) => {
                try {
                  await invoke("config_motor_id", { id: v });
                  setConfig(motorConfigSchema.parse(await invoke("get_motor_config")));
                } catch (e) {
                  toast.error(`id 设置失败: ${e}`);
                }
              }}
            />
          ) : (
            <ReadOnlyRow label="ID" value="未上报" />
          )}
          <ReadOnlyRow label="Rs" value={electrical ? `${electrical.rs} Ω` : "未上报"} />
          <ReadOnlyRow label="Ld" value={electrical ? `${electrical.ld} H` : "未上报"} />
          <ReadOnlyRow label="Lq" value={electrical ? `${electrical.lq} H` : "未上报"} />
          <ReadOnlyRow label="永磁磁链" value={electrical ? `${electrical.flux} Wb` : "未上报"} />
          <ReadOnlyRow label="磁链辨识速度" value={config.flux_speed != null ? `${config.flux_speed} 机械 rpm` : "未上报"} />
          <ReadOnlyRow label="State" value={state} />
        </CardContent>
      </Card>
      {config.current_limit != null ? (
        <FirmwareConfigCard
          name="过流保护"
          description="任一相电流的绝对值 |i| 超过此阈值会触发过流保护并进入 Fault。这不是电流指令的软限幅，也不是 Speed PI 的 OutputMax。必须为有限正数，仅 Ready 状态可修改；保存成功后自动写入 Flash 并读回配置。"
          value={{ current_limit: config.current_limit }}
          labels={{ current_limit: "单相绝对电流保护阈值 (A)" }}
          disabled={!ready}
          command="config_motor_current_limit"
          args={(v) => ({ currentLimit: v.current_limit })}
          validate={(v) =>
            Number.isFinite(v.current_limit) && v.current_limit > 0
              ? undefined
              : "单相绝对电流保护阈值必须为有限正数"
          }
        />
      ) : (
        <UnavailableConfigCard name="过流保护" reason={config.capabilities.current_limit.reason} />
      )}
      {config.bus_thresholds ? (
        <FirmwareConfigCard
          name="母线上下电阈值"
          description="依次为上电、掉电阈值（V），要求上电阈值大于掉电阈值且两者均为正数。仅 Ready 状态可修改，保存后写入 Flash；更改后固件按新阈值重新校零。"
          value={{ ...config.bus_thresholds }}
          labels={{ on: "上电阈值 (V)", off: "掉电阈值 (V)" }}
          disabled={!ready}
          command="config_motor_bus_thresholds"
          args={(v) => ({ on: v.on, off: v.off })}
          validate={(v) =>
            busThresholdsDraft.safeParse(v).success
              ? undefined
              : "母线阈值必须满足 0 < 掉电阈值 < 上电阈值"
          }
        />
      ) : (
        <UnavailableConfigCard name="母线上下电阈值" reason={config.capabilities.bus_thresholds.reason} />
      )}
      <p className="text-xs text-muted-foreground px-1">
        Rs / Ld / Lq / 永磁磁链（Wb）由校准识别，磁链辨识速度在校准页设置。
        持久配置写入成功后由固件保存 Flash。波形页支持相电流、d/q 电流、机械速度/位置、
        电角度、观测器电角度/电气速度以及旁路三路角度对比共八种实时流，get_none 停止输出。
      </p>
    </div>
  );
}
