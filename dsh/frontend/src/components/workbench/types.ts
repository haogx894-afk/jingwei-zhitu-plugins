import type { createNativeGISHost } from "@/api/nativeGISHost";
export type Host = ReturnType<typeof createNativeGISHost>;
export type Skill = {
  id: string;
  name: string;
  title: string;
  description: string;
  source_name?: string;
  category: string;
  version: number;
  builtin: boolean;
  text?: string;
  frontmatter?: Record<string, unknown>;
  resources?: Record<string, string>;
  resource_paths: string[];
};
export type Preferences = {
  font: string;
  font_size: number;
  paper: string;
  dpi: number;
  mode: "focus" | "professional";
  theme: "dark" | "light";
  recent_skills: string[];
};
export type Choice = { id: string; version: number };
export type Settings = {
  skill: Choice | null;
  figure_skill: Choice | null;
  mode: "focus" | "professional";
  units: Record<string, string>;
  series: Record<string, unknown>;
};
export const defaults: Preferences = {
  font: "Sans",
  font_size: 9,
  paper: "figure-2col",
  dpi: 300,
  mode: "focus",
  theme: "dark",
  recent_skills: [],
};
// Native JSON retains the engine's tagged enum shapes. Narrow each field at the UI boundary.
export type Native = Record<string, any>;
export const papers: Record<string, string> = {
  "figure-1col": "论文单栏 · 90 mm",
  "figure-1.5col": "论文 1.5 栏 · 140 mm",
  "figure-2col": "论文双栏 · 190 mm",
  "thesis-full": "学位论文 · 160 × 225 mm",
  "thesis-half": "学位论文半页 · 160 × 110 mm",
  a4: "A4",
  a3: "A3",
};
export function download(data: string | Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    typeof data === "string"
      ? new Blob([data], { type: "application/json" })
      : data,
  );
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export async function downloadWorkspaceFile(url: string, filename: string) {
  const response = await fetch(url, { credentials: 'same-origin' })
  if (!response.ok) throw new Error(`文件下载失败（${response.status}）`)
  download(await response.blob(), filename)
}
export const errorText = (e: unknown) =>
  e instanceof Error ? e.message : String(e);
