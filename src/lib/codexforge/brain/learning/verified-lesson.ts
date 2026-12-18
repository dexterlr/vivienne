/** Explicit operator input to POST /api/codexforge/brain/learning/verified-lesson. */
export type VerifiedLessonInput = Readonly<{
  profileId: string;
  reviewId: string;
  decision: string;
  evidence: string;
  worked?: string;
  failed?: string;
}>;

export type VerifiedLessonResult = Readonly<{ lessonId: string; replayed: boolean }>;
