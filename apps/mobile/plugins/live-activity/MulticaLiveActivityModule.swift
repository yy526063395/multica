import ActivityKit
import Foundation
import React

@objc(MulticaLiveActivity)
class MulticaLiveActivityModule: NSObject {
  private static let avatarCacheFilename = "active-agent-avatar.png"
  private let generationLock = NSLock()
  private var latestGeneration: UInt64 = 0

  private var appGroupIdentifier: String {
    let bundleId = Bundle.main.bundleIdentifier ?? "ai.multica.mobile"
    return "group.\(bundleId).liveactivity"
  }

  private func nextGeneration() -> UInt64 {
    generationLock.lock()
    defer { generationLock.unlock() }
    latestGeneration += 1
    return latestGeneration
  }

  private func isCurrentGeneration(_ gen: UInt64) -> Bool {
    generationLock.lock()
    defer { generationLock.unlock() }
    return gen == latestGeneration
  }

  @objc
  static func requiresMainQueueSetup() -> Bool {
    return false
  }

  @objc
  func isSupported(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    if #available(iOS 16.2, *) {
      resolve(ActivityAuthorizationInfo().areActivitiesEnabled)
    } else {
      resolve(false)
    }
  }

  @objc
  func updateTaskActivity(
    _ payload: NSDictionary,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard #available(iOS 16.2, *) else {
      resolve(false)
      return
    }
    guard ActivityAuthorizationInfo().areActivitiesEnabled else {
      resolve(false)
      return
    }

    let workspaceId = (payload["workspaceId"] as? String) ?? "default"
    let statusKey = (payload["statusKey"] as? String) ?? "running"
    let statusName = (payload["statusName"] as? String) ?? "进行中"
    let taskCount = (payload["taskCount"] as? NSNumber)?.intValue ?? 0
    let agentName = (payload["agentName"] as? String) ?? "Multica"
    let agentInitials = (payload["agentInitials"] as? String) ?? "M"
    let agentAvatarEmoji = payload["agentAvatarEmoji"] as? String
    let agentAvatarUrl = payload["agentAvatarUrl"] as? String
    let accentHex = (payload["accentHex"] as? String) ?? "#7C5CFF"

    if taskCount <= 0 {
      _ = nextGeneration()
      endAllActivities(resolve: resolve)
      return
    }

    let myGeneration = nextGeneration()
    Task {
      let avatarFilename = await downloadAvatarToAppGroup(urlString: agentAvatarUrl)
      // Drop stale updates if a newer update or endTaskActivity arrived while
      // the avatar image was downloading (prevents ghost "running" islands).
      guard isCurrentGeneration(myGeneration) else {
        resolve(false)
        return
      }

      let state = MulticaTaskActivityAttributes.ContentState(
        statusKey: statusKey,
        statusName: statusName,
        taskCount: taskCount,
        agentName: agentName,
        agentInitials: agentInitials,
        agentAvatarEmoji: agentAvatarEmoji,
        agentAvatarFilename: avatarFilename,
        accentHex: accentHex
      )

      let existingActivities = Activity<MulticaTaskActivityAttributes>.activities
      if let existing = existingActivities.first {
        await existing.update(ActivityContent(state: state, staleDate: nil))
        for duplicate in existingActivities.dropFirst() {
          await duplicate.end(nil, dismissalPolicy: .immediate)
        }
        resolve(true)
      } else {
        let attributes = MulticaTaskActivityAttributes(workspaceId: workspaceId)
        do {
          _ = try Activity.request(
            attributes: attributes,
            content: ActivityContent(state: state, staleDate: nil),
            pushType: nil
          )
          resolve(true)
        } catch {
          reject("live_activity_error", error.localizedDescription, error)
        }
      }
    }
  }

  @objc
  func endTaskActivity(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    guard #available(iOS 16.2, *) else {
      resolve(false)
      return
    }
    _ = nextGeneration()
    endAllActivities(resolve: resolve)
  }

  @available(iOS 16.2, *)
  private func endAllActivities(resolve: @escaping RCTPromiseResolveBlock) {
    Task {
      for activity in Activity<MulticaTaskActivityAttributes>.activities {
        await activity.end(nil, dismissalPolicy: .immediate)
      }
      resolve(true)
    }
  }

  private func downloadAvatarToAppGroup(urlString: String?) async -> String? {
    guard let urlString, !urlString.isEmpty,
          let url = URL(string: urlString),
          let container = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: appGroupIdentifier
          )
    else {
      return nil
    }

    do {
      let (data, response) = try await URLSession.shared.data(from: url)
      guard let http = response as? HTTPURLResponse,
            (200...299).contains(http.statusCode),
            !data.isEmpty
      else {
        return nil
      }
      let target = container.appendingPathComponent(Self.avatarCacheFilename)
      try data.write(to: target, options: .atomic)
      return Self.avatarCacheFilename
    } catch {
      return nil
    }
  }
}
