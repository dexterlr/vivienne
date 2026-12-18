import { z } from "zod";

export const studioOrigin = "http://127.0.0.1:3379";
export const studioHome = studioOrigin + "/animation-studio";
export const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const typedId = (kind: "project" | "shot" | "asset" | "job") =>
  z.string().max(128).regex(new RegExp("^" + kind + "_[a-z0-9]+(?:_[a-z0-9]+)*$"));
export const version = z.number().int().positive().max(1_000_000);
export const scope = z.object({ projectId: typedId("project"), shotId: typedId("shot") }).strict();
export const target = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("editor"), preset: z.literal("blank-blueprint-574") }).strict(),
  z.object({ kind: z.literal("unreal"), assetId: hash, version }).strict(),
  scope.extend({ kind: z.literal("blender"), jobId: typedId("job") }).strict(),
  scope.extend({ kind: z.literal("image"), turnId: hash }).strict(),
]);
export type Target = z.infer<typeof target>;
export const requestSchema = z.discriminatedUnion("action", [
  z.object({ action:z.literal("projects") }).strict(),
  z.object({ action:z.literal("shots"), projectId:typedId("project") }).strict(),
  z.object({ action: z.literal("library") }).strict(),
  scope.extend({ action: z.literal("choices"), kind: z.enum(["blender", "image"]) }).strict(),
  z.object({ action: z.literal("preview"), target }).strict(),
  z.object({ action: z.literal("approve"), target, digest: hash, approved: z.literal(true) }).strict(),
  z.object({ action: z.literal("run"), id: hash, digest: hash }).strict(),
  z.object({ action: z.literal("jobs") }).strict(),
  z.object({ action: z.literal("status"), id: hash }).strict(),
]);
export type Choice = { target: Target; title: string };
export type Review = { target: Target; title: string; detail: Record<string, string | number>;
  visual: { kind: "swatches"; before: string; after: string } | { kind: "image"; href: string; sha256: string };
  digest: string; ready: boolean; nativeState: string; result: string | null; resultHref: string | null };
export type Job = { id: string; digest: string; target: Target; title: string;
  state: "approved" | "handed-off" | "claimed" | "submitted" | "available" | "uncertain"; at: string };
export type PickerRow={id:string;label:string};
export type Reply = { choices?: Choice[]; projects?:PickerRow[]; shots?:PickerRow[]; review?: Review; job?: Job; jobs?: Job[]; direct?: boolean; notice?:string };
