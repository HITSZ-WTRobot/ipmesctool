import { atom } from "jotai";

export type PageID =
  | "Basic.DeviceInfo"
  | "Motor.PID"
  | "Motor.Encoder"
  | "Motor.Calibration"
  | "Motor.Observer"
  | "Debug.Serial"
  | "Debug.Plot";

export interface PageGroup {
  name: string;
  pages: Page[];
}

export interface Page {
  id: PageID;
  name: string;
}

export const pageAtom = atom<PageID>("Basic.DeviceInfo");

export const windowLockedAtom = atom<boolean>(false);

export const PageGroups: PageGroup[] = [
  {
    name: "设备",
    pages: [
      {
        id: "Basic.DeviceInfo",
        name: "设备信息",
      },
    ],
  },
  {
    name: "电机配置",
    pages: [
      {
        id: "Motor.PID",
        name: "环路参数",
      },
      {
        id: "Motor.Encoder",
        name: "编码器",
      },
      {
        id: "Motor.Calibration",
        name: "校准",
      },
      {
        id: "Motor.Observer",
        name: "无感观测",
      },
    ],
  },
  {
    name: "调试",
    pages: [
      {
        id: "Debug.Plot",
        name: "波形图",
      },
      {
        id: "Debug.Serial",
        name: "串口数据",
      },
    ],
  },
];
