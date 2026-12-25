import type { TextStyle } from "react-native";

export type AppName = "home" | "todo" | "news" | "books" | "learn" | "jobs" | "research" | "llm";
export interface Colors {
  ground: string; surface: string; raised: string; hover: string; track: string; selected: string;
  line: string; lineStrong: string; text: string; textMuted: string; scrim: string;
  error: string; errorSoft: string; warning: string; warningSoft: string; success: string; successSoft: string;
  dangerFill: string; dangerOn: string;
  chart1: string; chart2: string; chart3: string; chart4: string; chartOther: string; chartGrid: string;
  heatText: string; heatTextFull: string;
  accentIcon: string; accent: string; accentFill: string; accentHover: string; accentOn: string; accentText: string;
  accentSoft: string; accentBorder: string; accentFocus: string;
  accentHeat1: string; accentHeat2: string; accentHeat3: string; accentHeat4: string; accentHeat5: string;
}
type TypeName =
  | "titlePage" | "titleSection" | "titleItem" | "phoneTitle" | "phoneSection" | "phoneBody" | "phoneLabel"
  | "phoneSmall" | "phoneBar" | "numberLarge" | "number" | "reading" | "readingSerif" | "code" | "micro";
export type Type = Record<TypeName, TextStyle>;
export const space: Record<4 | 8 | 12 | 16 | 20 | 24 | 32 | 40 | 56, number>;
export const radius: Record<"tag" | "inner" | "tab" | "control" | "tabs" | "card" | "panel" | "round", number>;
export const size: Record<"control" | "controlLarge" | "sidebar" | "phoneBar", number>;
export const type: Type;
export const motion: { fast: number; base: number; slow: number };
export interface Theme { mode: "light" | "dark"; colors: Colors; space: typeof space; radius: typeof radius; size: typeof size; type: Type; motion: typeof motion }
export function theme(app: AppName, scheme: string | null | undefined): Theme;
