import { useCallback, useEffect, useState } from "react";
import { useAtomValue } from "jotai";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { FirmwareConfigCard } from "@/components/firmware-config-card";
import { UnavailableConfigCard } from "@/components/config-unavailable-card";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  RUNNING_STATES, SENSORLESS_MODE_LABELS, SENSORLESS_STATE_LABELS,
  hfiConfigDraft, observerFluxDraft, transitionDraft,
  type SensorlessMode,
} from "@/motor";
import { motorConfigAtom, motorConnectedAtom, motorDiagnosticsAtom, motorStateAtom } from "@/stores/motor";

export default function ObserverConfig() {
  const config = useAtomValue(motorConfigAtom);
  const state = useAtomValue(motorStateAtom);
  const diagnostics = useAtomValue(motorDiagnosticsAtom);
  const connected = useAtomValue(motorConnectedAtom);
  const [mode, setMode] = useState<SensorlessMode | null>(null);
  const [pendingMode, setPendingMode] = useState<SensorlessMode | null>(null);
  const [pending, setPending] = useState(false);

  const refreshMode = useCallback(async () => {
    if (!connected) return;
    try {
      setMode(await invoke<SensorlessMode>("get_motor_sensorless_mode"));
    } catch (error) {
      toast.error(`读取无感模式失败: ${error}`);
    }
  }, [connected]);

  useEffect(() => {
    setMode(null);
    void refreshMode();
  }, [refreshMode]);

  const applyMode = async () => {
    if (!pendingMode || pending) return;
    setPending(true);
    try {
      await invoke("motor_set_sensorless_mode", { mode: pendingMode });
      toast.success("固件已接受模式切换；实际接入模式以查询结果为准。");
      await refreshMode();
    } catch (error) {
      toast.error(`无感模式切换失败: ${error}`);
    } finally {
      setPending(false);
      setPendingMode(null);
    }
  };

  if (!connected) return <div>电机未连接</div>;
  if (!config) return <div>电机配置未加载</div>;

  const ready = state === "Ready";
  const bypassAllowed =
    RUNNING_STATES.includes(state) && (config.hfi?.voltage ?? 0) > 0;
  const configEditable = ready && (mode == null || mode === "disabled");

  return <div className="w-full p-4 space-y-4">
    <Card>
      <CardHeader><CardTitle className="text-base">无感接入</CardTitle></CardHeader>
      <CardContent className="text-sm space-y-3">
        <p>
          当前应用模式：<span className="font-mono">{mode == null ? "尚未查询" : SENSORLESS_MODE_LABELS[mode]}</span>
        </p>
        <p>
          观测诊断：<span className="font-mono">{diagnostics?.sensorlessState == null ? "尚未收到状态" : SENSORLESS_STATE_LABELS[diagnostics.sensorlessState]}</span>
          {diagnostics?.sensorlessState === 3 && "（注入电压超出允许范围后已失能）"}
          {diagnostics?.sensorlessState === 4 && "（观测输入或计算结果无效后已失能）"}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={!connected || pending || mode === "disabled"}
            onClick={() => setPendingMode("disabled")}
          >
            失能观测
          </Button>
          <Button
            disabled={!connected || pending || mode === "bypass" || !bypassAllowed}
            onClick={() => setPendingMode("bypass")}
          >
            请求旁路观测
          </Button>
          <Button variant="outline" disabled title="固件预留，当前返回 error unsupported">
            无感闭环（预留）
          </Button>
        </div>
        <p className="text-muted-foreground">
          失能后观测电角度与电角速度均透传编码器反馈并停止注入；旁路要求电机处于
          CurrentControl / SpeedControl / PositionControl，且 HFI 注入电压大于零。
          停机、反馈无效或观测保护触发时固件自动恢复失能。设置应答不代表观测已收敛。
        </p>
      </CardContent>
    </Card>
    {config.hfi ? (
      <FirmwareConfigCard
        name="HFI 高频注入"
        description="注入电压 ≥ 0 V；电流滤波频率位于 (0, 2000] Hz；速度滤波频率位于 (0, 2500) Hz；PLL Kp/Ki > 0。仅 Ready 且观测失能时可写，成功写 Flash 并读回。"
        value={config.hfi} labels={{ voltage: "注入电压 (V)", current_filter: "电流滤波 (Hz)", kp: "PLL Kp", ki: "PLL Ki", speed_filter: "速度滤波 (Hz)" }}
        disabled={!configEditable || pending} command="config_motor_hfi"
        args={(v) => ({ voltage: v.voltage, currentFilter: v.current_filter, kp: v.kp, ki: v.ki, speedFilter: v.speed_filter })}
        validate={(v) => hfiConfigDraft.safeParse(v).success ? undefined : "HFI 参数必须有限：电压 ≥ 0，Kp/Ki > 0，电流滤波 (0, 2000] Hz，速度滤波 0 < Hz < 2500"}
      />
    ) : (
      <UnavailableConfigCard name="HFI 高频注入" reason={config.capabilities.hfi.reason} />
    )}
    {config.observer_flux ? (
      <FirmwareConfigCard
        name="磁链观测器" description="Gamma ∈ (0, 10¹²]；PLL Kp ∈ (0, 10⁶]、Ki ∈ (0, 10⁸]。仅 Ready，成功写 Flash 并读回。"
        value={config.observer_flux} labels={{ gamma: "Gamma", kp: "PLL Kp", ki: "PLL Ki" }} disabled={!configEditable || pending}
        command="config_motor_observer_flux" args={(v) => v}
        validate={(v) => observerFluxDraft.safeParse(v).success ? undefined : "磁链观测器参数必须有限且满足 Gamma/Kp/Ki 的标示范围"}
      />
    ) : (
      <UnavailableConfigCard name="磁链观测器" reason={config.capabilities.observer_flux.reason} />
    )}
    {config.transition ? (
      <FirmwareConfigCard
        name="观测器过渡区" description="单位是电气 rpm（非机械 rpm），必须满足 0 ≤ Low < High ≤ 1000000。仅 Ready，成功写 Flash 并读回。"
        value={config.transition} labels={{ low: "Low (电气 rpm)", high: "High (电气 rpm)" }} disabled={!configEditable || pending}
        command="config_motor_observer_transition" args={(v) => v}
        validate={(v) => transitionDraft.safeParse(v).success ? undefined : "过渡区必须为有限数，且 0 ≤ Low < High ≤ 1000000 电气 rpm"}
      />
    ) : (
      <UnavailableConfigCard name="观测器过渡区" reason={config.capabilities.transition.reason} />
    )}
    <Card>
      <CardHeader><CardTitle className="text-base">旁路调试数据</CardTitle></CardHeader>
      <CardContent className="text-sm space-y-2">
        <p>
          波形页的“观测器三路对比”使用 <code>get observer compare</code>，同时显示编码器、HFI 和磁链观测电角度。
          仅在观测使能、速度处于过渡区且两个观测器都有可用样本时发送；该数据不代表已通过切换有效性判断。
        </p>
        <p className="text-muted-foreground">
          观测器电角度与电气速度分别使用 <code>get_observer_pos</code> 与 <code>get observer speed</code>；
          get_none 停止输出。
        </p>
      </CardContent>
    </Card>
    <AlertDialog open={pendingMode !== null} onOpenChange={(open) => { if (!open) setPendingMode(null); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>确认切换到{SENSORLESS_MODE_LABELS[pendingMode ?? "disabled"]}</AlertDialogTitle>
          <AlertDialogDescription>此操作改变当前运行时行为，不保存 Flash。请确保电机已牢固固定并具备自由旋转空间；实际生效模式以控制周期查询结果为准。</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>取消</AlertDialogCancel><AlertDialogAction disabled={pending} onClick={() => void applyMode()}>确认操作</AlertDialogAction></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
