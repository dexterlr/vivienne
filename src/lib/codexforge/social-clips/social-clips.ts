export const MAX_POST_LENGTH = 2200;

export type SocialClip = {
  id: string;
  title: string;
  projectId: string;
  characterId: string | null;
  sceneId: string | null;
  renderId: string;
  sha256: string;
  byteLength: number;
  registeredAt: string;
  draft: { text: string; revision: number };
};
