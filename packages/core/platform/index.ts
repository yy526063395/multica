export { CoreProvider } from "./core-provider";
export type { CoreProviderProps, ClientIdentity } from "./types";
export { AuthInitializer } from "./auth-initializer";
export { defaultStorage } from "./storage";
export { createPersistStorage } from "./persist-storage";
export { createWorkspaceAwareStorage, setCurrentWorkspace, getCurrentSlug, getCurrentWsId, subscribeToCurrentSlug, registerForWorkspaceRehydration } from "./workspace-storage";
export { clearWorkspaceStorage } from "./storage-cleanup";
export { clearClientSessionData } from "./session-cleanup";
export {
  registerSystemNotificationClickHandler,
  isWebNotificationSupported,
  getWebNotificationPermission,
  requestWebNotificationPermission,
  showWebNotification,
  showSystemNotification,
  holdProjectNotificationFocus,
  claimProjectNotification,
  systemNotificationSuppressedByFocus,
  systemNotificationPath,
  type SystemNotificationPayload,
  type WebNotificationPermission,
} from "./system-notification";
export {
  DYNAMIC_ISLAND_MAX_TITLE_LENGTH,
  DYNAMIC_ISLAND_MAX_BODY_LENGTH,
  DYNAMIC_ISLAND_MAX_IDENTIFIER_LENGTH,
  DYNAMIC_ISLAND_VIEW_KEYS,
  DEFAULT_DYNAMIC_ISLAND_WATCHED_VIEWS,
  DYNAMIC_ISLAND_ANIMATION_MODES,
  DEFAULT_DYNAMIC_ISLAND_ANIMATION,
  DEFAULT_DYNAMIC_ISLAND_STATUS_ANIMATIONS,
  getDefaultDynamicIslandStatusAnimation,
  resolveDynamicIslandStatusAnimation,
  truncateDynamicIslandText,
  classifyDynamicIslandInboxItem,
  notifyDynamicIslandFromInbox,
  isDynamicIslandSupported,
  getDynamicIslandPreferences,
  setDynamicIslandEnabled,
  setDynamicIslandWatchedViews,
  setDynamicIslandStatusAnimations,
  setDynamicIslandAnimation,
  reportDynamicIslandViewCounts,
  previewDynamicIslandAlert,
  type DynamicIslandAlertPayload,
  type DynamicIslandActorInfo,
  type DynamicIslandAnimationMode,
  type DynamicIslandIssueItem,
  type DynamicIslandKind,
  type DynamicIslandReason,
  type DynamicIslandPreferences,
  type DynamicIslandPreferencesUpdate,
  type DynamicIslandStatusMeta,
  type DynamicIslandViewCountsPayload,
  type DynamicIslandViewKey,
} from "./dynamic-island";
