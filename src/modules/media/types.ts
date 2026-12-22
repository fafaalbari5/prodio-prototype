export type AssetCategory = "VIDEO" | "AUDIO" | "IMAGE";

export type UserRole = "CLIENT" | "PM" | "EDITOR";

export type ContractStatus =
  | "IN_PRODUCTION"
  | "IN_REVIEW"
  | "REVISION_IN_PROGRESS"
  | "APPROVED"
  | "COMPLETED";

export type VersionStatus =
  | "UPLOADING"
  | "WATERMARKING"
  | "IN_REVIEW"
  | "ARCHIVED"
  | "APPROVED"
  | "FAILED";

export type RevisionRoundStatus = "OPEN" | "LOCKED_SUBMITTED" | "RESOLVED";

export type AssetVersion = {
  id: string;
  contractId: string;
  versionNumber: number;
  fileName: string;
  originalKey: string;
  previewKey: string | null;
  originalSizeBytes: number;
  previewSizeBytes: number | null;
  originalSha256: string | null;
  watermarkLabel: string | null;
  status: VersionStatus;
  createdAt: string;
};

/**
 * Sanitized view for CLIENT: never exposes `originalKey` or upload URLs.
 */
export type SafeAssetVersionView = {
  id: string;
  versionNumber: number;
  fileName: string;
  previewUrl: string | null;
  previewSizeBytes: number | null;
  originalSizeBytes?: number; // Shown only to EDITOR/PM
  originalSha256: string | null;
  watermarkLabel: string | null;
  status: VersionStatus;
  createdAt: string;
};

export type AnnotationShape =
  | { type: "pin"; x: number; y: number; color?: string }
  | { type: "circle"; x: number; y: number; rx: number; ry: number; color?: string }
  | { type: "rect"; x: number; y: number; w: number; h: number; color?: string }
  | { type: "arrow"; x1: number; y1: number; x2: number; y2: number; color?: string }
  | { type: "line"; x1: number; y1: number; x2: number; y2: number; color?: string }
  | { type: "freehand"; points: { x: number; y: number }[]; color?: string };

export type ReviewComment = {
  id: string;
  contractId: string;
  versionId: string;
  roundNumber: number;
  authorRole: UserRole;
  body: string;
  timestampSec: number | null;    // VIDEO & AUDIO (start)
  endTimestampSec: number | null; // VIDEO & AUDIO (optional range end)
  posX: number | null;            // VIDEO & IMAGE (0..100%)
  posY: number | null;            // VIDEO & IMAGE (0..100%)
  annotations: AnnotationShape[];
  voiceNoteKey?: string | null;
  voiceNoteUrl?: string | null;
  voiceNoteDurationSec?: number | null;
  locked: boolean;
  createdAt: string;
};

export type RevisionRound = {
  roundNumber: number;
  status: RevisionRoundStatus;
  isPaidAddOn: boolean;
  submittedAt: string | null;
};

export type ContractState = {
  id: string;
  title: string;
  clientName: string;
  category: AssetCategory;
  status: ContractStatus;
  remainingQuota: number;
  currentRoundNumber: number;
  changeOrderPending: boolean;
  changeOrderAmount: number;
  finalInvoicePaid: boolean;
  zipArchiveKey: string | null;
  zipArchiveSha256: string | null;
  integrityVerifiedAt: string | null;
  activeVersionId: string | null;
  versions: AssetVersion[];
  rounds: RevisionRound[];
  comments: ReviewComment[];
};

export type ContractSnapshot = {
  id: string;
  title: string;
  clientName: string;
  category: AssetCategory;
  status: ContractStatus;
  remainingQuota: number;
  currentRoundNumber: number;
  changeOrderPending: boolean;
  changeOrderAmount: number;
  finalInvoicePaid: boolean;
  zipReady: boolean;
  zipArchiveSha256: string | null;
  integrityVerifiedAt: string | null;
  activeVersionId: string | null;
  versions: SafeAssetVersionView[];
  rounds: RevisionRound[];
  comments: ReviewComment[];
};

