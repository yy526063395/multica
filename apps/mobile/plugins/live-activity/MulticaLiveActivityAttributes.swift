import ActivityKit
import Foundation

@available(iOS 16.2, *)
public struct MulticaTaskActivityAttributes: ActivityAttributes {
  public struct ContentState: Codable, Hashable {
    public var statusKey: String
    public var statusName: String
    public var taskCount: Int
    public var agentName: String
    public var agentInitials: String
    public var agentAvatarEmoji: String?
    public var agentAvatarFilename: String?
    public var accentHex: String

    public init(
      statusKey: String,
      statusName: String,
      taskCount: Int,
      agentName: String,
      agentInitials: String,
      agentAvatarEmoji: String? = nil,
      agentAvatarFilename: String? = nil,
      accentHex: String = "#7C5CFF"
    ) {
      self.statusKey = statusKey
      self.statusName = statusName
      self.taskCount = taskCount
      self.agentName = agentName
      self.agentInitials = agentInitials
      self.agentAvatarEmoji = agentAvatarEmoji
      self.agentAvatarFilename = agentAvatarFilename
      self.accentHex = accentHex
    }

    public var headline: String {
      "【\(statusName)】\(taskCount)条任务"
    }
  }

  public var workspaceId: String

  public init(workspaceId: String) {
    self.workspaceId = workspaceId
  }
}
