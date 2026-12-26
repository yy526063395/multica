package main

import (
	"context"

	"github.com/multica-ai/multica/server/internal/events"
	"github.com/multica-ai/multica/server/internal/service"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

// registerReviewListeners keeps review items synchronized in real time when
// dispatched Code Review Expert or Browser Functional Tester tasks transition
// through running, completed, failed, or cancelled states.
func registerReviewListeners(bus *events.Bus, svc *service.ReviewService) {
	if svc == nil {
		return
	}
	ctx := context.Background()
	handle := func(e events.Event) {
		payload, ok := e.Payload.(map[string]any)
		if !ok {
			return
		}
		taskID, ok := payload["task_id"].(string)
		if !ok || taskID == "" {
			return
		}
		task, err := svc.Queries.GetAgentTask(ctx, parseUUID(taskID))
		if err != nil {
			return
		}
		svc.SyncReviewFromTask(ctx, task, e.Type)
	}

	bus.Subscribe(protocol.EventTaskRunning, handle)
	bus.Subscribe(protocol.EventTaskCompleted, handle)
	bus.Subscribe(protocol.EventTaskFailed, handle)
	bus.Subscribe(protocol.EventTaskCancelled, handle)
}
