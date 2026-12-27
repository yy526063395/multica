import ActivityKit
import SwiftUI
import UIKit
import WidgetKit

@available(iOS 16.2, *)
private enum MulticaAppGroup {
  static var identifier: String {
    let bundleId = Bundle.main.bundleIdentifier ?? "ai.multica.mobile"
    let suffix = ".LiveActivity"
    let hostBundleId = bundleId.hasSuffix(suffix)
      ? String(bundleId.dropLast(suffix.count))
      : bundleId
    return "group.\(hostBundleId).liveactivity"
  }

  static func avatarImage(filename: String?) -> UIImage? {
    guard let filename, !filename.isEmpty,
          let container = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: identifier
          )
    else {
      return nil
    }
    let url = container.appendingPathComponent(filename)
    guard let data = try? Data(contentsOf: url) else { return nil }
    return UIImage(data: data)
  }
}

@available(iOS 16.2, *)
private struct AgentAvatarView: View {
  let state: MulticaTaskActivityAttributes.ContentState
  let size: CGFloat

  var body: some View {
    if let emoji = state.agentAvatarEmoji, !emoji.isEmpty {
      Text(emoji)
        .font(.system(size: size * 0.62))
        .frame(width: size, height: size)
        .background(Color.white.opacity(0.14))
        .clipShape(Circle())
    } else if let image = MulticaAppGroup.avatarImage(filename: state.agentAvatarFilename) {
      Image(uiImage: image)
        .resizable()
        .aspectRatio(contentMode: .fill)
        .frame(width: size, height: size)
        .clipShape(Circle())
    } else {
      Text(state.agentInitials.isEmpty ? "M" : state.agentInitials)
        .font(.system(size: max(9, size * 0.42), weight: .semibold))
        .foregroundColor(.white)
        .frame(width: size, height: size)
        .background(Color(hex: state.accentHex))
        .clipShape(Circle())
    }
  }
}

private extension Color {
  init(hex: String) {
    let cleaned = hex.trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
    var value: UInt64 = 0
    Scanner(string: cleaned).scanHexInt64(&value)
    let r = Double((value >> 16) & 0xFF) / 255.0
    let g = Double((value >> 8) & 0xFF) / 255.0
    let b = Double(value & 0xFF) / 255.0
    self.init(red: r, green: g, blue: b)
  }
}

@available(iOS 16.2, *)
struct MulticaLiveActivityWidget: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: MulticaTaskActivityAttributes.self) { context in
      // Lock Screen / Banner presentation
      HStack(spacing: 12) {
        AgentAvatarView(state: context.state, size: 32)
        VStack(alignment: .leading, spacing: 2) {
          Text(context.state.headline)
            .font(.system(size: 15, weight: .semibold))
            .foregroundColor(.primary)
            .lineLimit(1)
          Text(context.state.agentName)
            .font(.system(size: 12))
            .foregroundColor(.secondary)
            .lineLimit(1)
        }
        Spacer(minLength: 0)
      }
      .padding(.horizontal, 16)
      .padding(.vertical, 12)
      .activityBackgroundTint(Color.black.opacity(0.85))
      .activitySystemActionForegroundColor(.white)
    } dynamicIsland: { context in
      DynamicIsland {
        DynamicIslandExpandedRegion(.leading) {
          AgentAvatarView(state: context.state, size: 30)
            .padding(.leading, 4)
        }
        DynamicIslandExpandedRegion(.center) {
          Text(context.state.headline)
            .font(.system(size: 15, weight: .semibold))
            .foregroundColor(.white)
            .lineLimit(1)
        }
        DynamicIslandExpandedRegion(.trailing) {
          Text("\(context.state.taskCount)条")
            .font(.system(size: 13, weight: .semibold))
            .foregroundColor(Color(hex: context.state.accentHex))
            .padding(.trailing, 4)
        }
        DynamicIslandExpandedRegion(.bottom) {
          HStack {
            Text(context.state.agentName)
              .font(.system(size: 12))
              .foregroundColor(.white.opacity(0.72))
              .lineLimit(1)
            Spacer()
          }
          .padding(.horizontal, 6)
        }
      } compactLeading: {
        AgentAvatarView(state: context.state, size: 20)
      } compactTrailing: {
        Text("【\(context.state.statusName)】\(context.state.taskCount)条")
          .font(.system(size: 12, weight: .semibold))
          .foregroundColor(.white)
          .lineLimit(1)
      } minimal: {
        AgentAvatarView(state: context.state, size: 20)
      }
    }
  }
}

@available(iOS 16.2, *)
@main
struct MulticaLiveActivityBundle: WidgetBundle {
  var body: some Widget {
    MulticaLiveActivityWidget()
  }
}
