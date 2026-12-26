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
  truncateDynamicIslandText,
  classifyDynamicIslandInboxItem,
  notifyDynamicIslandFromInbox,
  isDynamicIslandSupported,
  getDynamicIslandPreferences,
  setDynamicIslandEnabled,
  previewDynamicIslandAlert,
  type DynamicIslandAlertPayload,
  type DynamicIslandKind,
  type DynamicIslandReason,
  type DynamicIslandPreferences,
} from "./dynamic-island";
