package main

import (
	"crypto/rand"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
)

const (
	pairCodeTTL        = 10 * time.Minute
	httpForwardTimeout = 45 * time.Second
	maxHTTPBodyBytes   = 25 * 1024 * 1024
	wsPingInterval     = 25 * time.Second
	wsPongWait         = 60 * time.Second
)

var hopByHopHeaders = map[string]bool{
	"connection":          true,
	"keep-alive":          true,
	"proxy-authenticate":  true,
	"proxy-authorization": true,
	"te":                  true,
	"trailer":             true,
	"transfer-encoding":   true,
	"upgrade":             true,
	"host":                true,
	"content-length":      true,
}

// RelayMessage is the JSON envelope sent between the relay and a PC tunnel.
type RelayMessage struct {
	Type string `json:"type"`

	// Registration / pairing
	TunnelID      string `json:"tunnelId,omitempty"`
	RelayToken    string `json:"relayToken,omitempty"`
	PairCode      string `json:"pairCode,omitempty"`
	ExpiresAt     int64  `json:"expiresAt,omitempty"`
	HostName      string `json:"hostName,omitempty"`
	WorkspaceSlug string `json:"workspaceSlug,omitempty"`
	WorkspaceName string `json:"workspaceName,omitempty"`
	AuthToken     string `json:"authToken,omitempty"`
	DeviceName    string `json:"deviceName,omitempty"`
	Error         string `json:"error,omitempty"`

	// HTTP forwarding
	ID      string              `json:"id,omitempty"`
	Method  string              `json:"method,omitempty"`
	Path    string              `json:"path,omitempty"`
	Status  int                 `json:"status,omitempty"`
	Headers map[string][]string `json:"headers,omitempty"`
	BodyB64 string              `json:"bodyB64,omitempty"`

	// WebSocket forwarding
	WSID     string `json:"wsId,omitempty"`
	IsBinary bool   `json:"isBinary,omitempty"`
	Data     string `json:"data,omitempty"`
	Code     int    `json:"code,omitempty"`
	Reason   string `json:"reason,omitempty"`
}

type pairEntry struct {
	code          string
	tunnelID      string
	relayToken    string
	hostName      string
	workspaceSlug string
	workspaceName string
	authToken     string
	expiresAt     time.Time
	used          bool
}

type wsSession struct {
	conn    *websocket.Conn
	writeMu sync.Mutex
	closed  chan struct{}
	once    sync.Once
}

func (s *wsSession) send(msgType int, payload []byte) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	_ = s.conn.SetWriteDeadline(time.Now().Add(15 * time.Second))
	return s.conn.WriteMessage(msgType, payload)
}

func (s *wsSession) closeWith(code int, reason string) {
	s.once.Do(func() {
		s.writeMu.Lock()
		_ = s.conn.WriteControl(
			websocket.CloseMessage,
			websocket.FormatCloseMessage(code, reason),
			time.Now().Add(3*time.Second),
		)
		_ = s.conn.Close()
		s.writeMu.Unlock()
		close(s.closed)
	})
}

type tunnel struct {
	id         string
	relayToken string
	hostName   string
	conn       *websocket.Conn
	writeMu    sync.Mutex

	mu         sync.Mutex
	pending    map[string]chan RelayMessage
	wsSessions map[string]*wsSession
	workspace  workspaceMeta
	closed     bool
	closeCh    chan struct{}
}

type workspaceMeta struct {
	slug      string
	name      string
	authToken string
}

func (t *tunnel) sendJSON(msg RelayMessage) error {
	t.writeMu.Lock()
	defer t.writeMu.Unlock()
	_ = t.conn.SetWriteDeadline(time.Now().Add(20 * time.Second))
	return t.conn.WriteJSON(msg)
}

func (t *tunnel) sendPing() error {
	t.writeMu.Lock()
	defer t.writeMu.Unlock()
	_ = t.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
	return t.conn.WriteMessage(websocket.PingMessage, nil)
}

func (t *tunnel) shutdown() {
	t.mu.Lock()
	if t.closed {
		t.mu.Unlock()
		return
	}
	t.closed = true
	close(t.closeCh)
	pending := t.pending
	t.pending = make(map[string]chan RelayMessage)
	sessions := t.wsSessions
	t.wsSessions = make(map[string]*wsSession)
	t.mu.Unlock()

	for _, ch := range pending {
		close(ch)
	}
	for _, s := range sessions {
		s.closeWith(websocket.CloseGoingAway, "pc offline")
	}
	t.writeMu.Lock()
	_ = t.conn.Close()
	t.writeMu.Unlock()
}

// RelayServer manages PC reverse WebSocket tunnels, one-time pairing codes,
// and HTTP/WebSocket forwarding for mobile clients.
type RelayServer struct {
	upgrader websocket.Upgrader

	mu      sync.RWMutex
	tunnels map[string]*tunnel
	pairs   map[string]*pairEntry
}

// NewRelayServer creates a new RelayServer.
func NewRelayServer() *RelayServer {
	return &RelayServer{
		upgrader: websocket.Upgrader{
			ReadBufferSize:  32 * 1024,
			WriteBufferSize: 32 * 1024,
			CheckOrigin:     func(_ *http.Request) bool { return true },
		},
		tunnels: make(map[string]*tunnel),
		pairs:   make(map[string]*pairEntry),
	}
}

// Handler returns the HTTP handler serving all relay routes.
func (s *RelayServer) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("/health", s.handleHealth)
	mux.HandleFunc("/pc/connect", s.handlePCConnect)
	mux.HandleFunc("/pair/claim", s.handlePairClaim)
	mux.HandleFunc("/t/", s.handleTunnelRequest)
	return withCORS(mux)
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		origin := r.Header.Get("Origin")
		if origin == "" {
			origin = "*"
		}
		w.Header().Set("Access-Control-Allow-Origin", origin)
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Relay-Token, X-Workspace-Slug, X-Client-Platform, X-Client-OS, X-Client-Version, X-Request-ID")
		w.Header().Set("Access-Control-Max-Age", "86400")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *RelayServer) handleHealth(w http.ResponseWriter, _ *http.Request) {
	s.mu.RLock()
	count := len(s.tunnels)
	s.mu.RUnlock()
	writeJSON(w, http.StatusOK, map[string]any{
		"status":  "ok",
		"tunnels": count,
	})
}

func (s *RelayServer) createPairLocked(t *tunnel, meta workspaceMeta) *pairEntry {
	s.cleanupExpiredPairsLocked()
	code := randomHex(16)
	entry := &pairEntry{
		code:          code,
		tunnelID:      t.id,
		relayToken:    t.relayToken,
		hostName:      t.hostName,
		workspaceSlug: meta.slug,
		workspaceName: meta.name,
		authToken:     meta.authToken,
		expiresAt:     time.Now().Add(pairCodeTTL),
	}
	s.pairs[code] = entry
	return entry
}

func (s *RelayServer) cleanupExpiredPairsLocked() {
	now := time.Now()
	for k, v := range s.pairs {
		if now.After(v.expiresAt) || v.used {
			delete(s.pairs, k)
		}
	}
}

func (s *RelayServer) handlePCConnect(w http.ResponseWriter, r *http.Request) {
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		log.Printf("pc upgrade failed: %v", err)
		return
	}
	conn.SetReadLimit(maxHTTPBodyBytes*2 + 1024*1024)

	_ = conn.SetReadDeadline(time.Now().Add(15 * time.Second))
	var reg RelayMessage
	if err := conn.ReadJSON(&reg); err != nil || reg.Type != "register" {
		_ = conn.WriteJSON(RelayMessage{Type: "error", Error: "expected register message"})
		_ = conn.Close()
		return
	}

	_ = conn.SetReadDeadline(time.Now().Add(wsPongWait))
	conn.SetPongHandler(func(string) error {
		return conn.SetReadDeadline(time.Now().Add(wsPongWait))
	})

	meta := workspaceMeta{
		slug:      strings.TrimSpace(reg.WorkspaceSlug),
		name:      strings.TrimSpace(reg.WorkspaceName),
		authToken: reg.AuthToken,
	}

	tunnelID := strings.TrimSpace(reg.TunnelID)
	relayToken := strings.TrimSpace(reg.RelayToken)

	s.mu.Lock()
	var oldTunnel *tunnel
	if tunnelID != "" && relayToken != "" {
		if existing, ok := s.tunnels[tunnelID]; ok {
			if constantTimeEqual(existing.relayToken, relayToken) {
				oldTunnel = existing
			} else {
				// Prevent hijacking an existing tunnelId with wrong token.
				tunnelID = ""
				relayToken = ""
			}
		}
	}
	if tunnelID == "" || relayToken == "" {
		tunnelID = randomHex(16)
		relayToken = randomHex(32)
	}
	hostName := strings.TrimSpace(reg.HostName)
	if hostName == "" {
		hostName = "PC"
	}
	t := &tunnel{
		id:         tunnelID,
		relayToken: relayToken,
		hostName:   hostName,
		conn:       conn,
		pending:    make(map[string]chan RelayMessage),
		wsSessions: make(map[string]*wsSession),
		workspace:  meta,
		closeCh:    make(chan struct{}),
	}
	s.tunnels[tunnelID] = t
	pair := s.createPairLocked(t, meta)
	s.mu.Unlock()

	if oldTunnel != nil {
		oldTunnel.shutdown()
	}

	if err := t.sendJSON(RelayMessage{
		Type:          "registered",
		TunnelID:      t.id,
		RelayToken:    t.relayToken,
		PairCode:      pair.code,
		ExpiresAt:     pair.expiresAt.UnixMilli(),
		WorkspaceSlug: meta.slug,
		WorkspaceName: meta.name,
	}); err != nil {
		s.removeTunnel(t)
		t.shutdown()
		return
	}

	log.Printf("pc tunnel registered: id=%s host=%q workspace=%q", t.id, t.hostName, meta.slug)

	go func() {
		ticker := time.NewTicker(wsPingInterval)
		defer ticker.Stop()
		for {
			select {
			case <-ticker.C:
				if err := t.sendPing(); err != nil {
					t.shutdown()
					return
				}
			case <-t.closeCh:
				return
			}
		}
	}()

	defer func() {
		s.removeTunnel(t)
		t.shutdown()
		log.Printf("pc tunnel disconnected: id=%s", t.id)
	}()

	for {
		var msg RelayMessage
		if err := conn.ReadJSON(&msg); err != nil {
			return
		}
		_ = conn.SetReadDeadline(time.Now().Add(wsPongWait))
		switch msg.Type {
		case "refresh_pair":
			nextMeta := workspaceMeta{
				slug:      strings.TrimSpace(msg.WorkspaceSlug),
				name:      strings.TrimSpace(msg.WorkspaceName),
				authToken: msg.AuthToken,
			}
			if nextMeta.slug == "" {
				nextMeta.slug = t.workspace.slug
			}
			if nextMeta.name == "" {
				nextMeta.name = t.workspace.name
			}
			if nextMeta.authToken == "" {
				nextMeta.authToken = t.workspace.authToken
			}
			t.mu.Lock()
			t.workspace = nextMeta
			t.mu.Unlock()

			s.mu.Lock()
			p := s.createPairLocked(t, nextMeta)
			s.mu.Unlock()

			_ = t.sendJSON(RelayMessage{
				Type:          "registered",
				TunnelID:      t.id,
				RelayToken:    t.relayToken,
				PairCode:      p.code,
				ExpiresAt:     p.expiresAt.UnixMilli(),
				WorkspaceSlug: nextMeta.slug,
				WorkspaceName: nextMeta.name,
			})

		case "http_res":
			t.mu.Lock()
			ch, ok := t.pending[msg.ID]
			if ok {
				delete(t.pending, msg.ID)
			}
			t.mu.Unlock()
			if ok {
				select {
				case ch <- msg:
				default:
				}
				close(ch)
			}

		case "ws_msg":
			t.mu.Lock()
			sess := t.wsSessions[msg.WSID]
			t.mu.Unlock()
			if sess == nil {
				continue
			}
			if msg.IsBinary {
				raw, err := base64.StdEncoding.DecodeString(msg.Data)
				if err == nil {
					if err := sess.send(websocket.BinaryMessage, raw); err != nil {
						sess.closeWith(websocket.CloseInternalServerErr, "write failed")
					}
				}
			} else {
				if err := sess.send(websocket.TextMessage, []byte(msg.Data)); err != nil {
					sess.closeWith(websocket.CloseInternalServerErr, "write failed")
				}
			}

		case "ws_close":
			t.mu.Lock()
			sess, ok := t.wsSessions[msg.WSID]
			if ok {
				delete(t.wsSessions, msg.WSID)
			}
			t.mu.Unlock()
			if ok {
				code := msg.Code
				if code < 1000 || code >= 5000 || code == 1005 || code == 1006 || code == 1015 {
					code = websocket.CloseNormalClosure
				}
				sess.closeWith(code, msg.Reason)
			}

		case "ping":
			_ = t.sendJSON(RelayMessage{Type: "pong"})
		}
	}
}

func (s *RelayServer) removeTunnel(t *tunnel) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if cur, ok := s.tunnels[t.id]; ok && cur == t {
		delete(s.tunnels, t.id)
	}
}

func (s *RelayServer) handlePairClaim(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeJSON(w, http.StatusMethodNotAllowed, map[string]string{"error": "method_not_allowed"})
		return
	}

	var req struct {
		PairCode   string `json:"pairCode"`
		DeviceName string `json:"deviceName"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid_json"})
		return
	}
	code := strings.TrimSpace(req.PairCode)
	if code == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing_pair_code"})
		return
	}

	s.mu.Lock()
	entry, ok := s.pairs[code]
	if !ok {
		s.mu.Unlock()
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "pair_code_not_found", "message": "Pairing code is invalid or expired"})
		return
	}
	if entry.used {
		delete(s.pairs, code)
		s.mu.Unlock()
		writeJSON(w, http.StatusGone, map[string]string{"error": "pair_code_used", "message": "Pairing code has already been used"})
		return
	}
	if time.Now().After(entry.expiresAt) {
		delete(s.pairs, code)
		s.mu.Unlock()
		writeJSON(w, http.StatusGone, map[string]string{"error": "pair_code_expired", "message": "Pairing code has expired"})
		return
	}
	entry.used = true
	delete(s.pairs, code)
	t := s.tunnels[entry.tunnelID]
	s.mu.Unlock()

	if t == nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "pc_offline", "message": "Target PC is offline"})
		return
	}

	deviceName := strings.TrimSpace(req.DeviceName)
	if deviceName == "" {
		deviceName = "Mobile"
	}
	_ = t.sendJSON(RelayMessage{
		Type:       "paired",
		DeviceName: deviceName,
	})

	writeJSON(w, http.StatusOK, map[string]any{
		"tunnelId":      entry.tunnelID,
		"relayToken":    entry.relayToken,
		"hostName":      entry.hostName,
		"workspaceSlug": entry.workspaceSlug,
		"workspaceName": entry.workspaceName,
		"authToken":     entry.authToken,
	})
}

func (s *RelayServer) handleTunnelRequest(w http.ResponseWriter, r *http.Request) {
	// Path format: /t/{tunnelId}/...
	rest := strings.TrimPrefix(r.URL.Path, "/t/")
	if rest == "" {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "missing_tunnel_id"})
		return
	}
	slashIdx := strings.IndexByte(rest, '/')
	var tunnelID, targetPath string
	if slashIdx < 0 {
		tunnelID = rest
		targetPath = "/"
	} else {
		tunnelID = rest[:slashIdx]
		targetPath = rest[slashIdx:]
	}

	relayToken := strings.TrimSpace(r.Header.Get("X-Relay-Token"))
	if relayToken == "" {
		relayToken = strings.TrimSpace(r.URL.Query().Get("relay_token"))
	}

	s.mu.RLock()
	t, ok := s.tunnels[tunnelID]
	s.mu.RUnlock()
	if !ok {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "pc_offline", "message": "Target PC is offline"})
		return
	}
	if !constantTimeEqual(t.relayToken, relayToken) {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "invalid_relay_token", "message": "Invalid relay token"})
		return
	}

	// Preserve query parameters except internal relay_token
	q := r.URL.Query()
	q.Del("relay_token")
	if encoded := q.Encode(); encoded != "" {
		targetPath = targetPath + "?" + encoded
	}

	if websocket.IsWebSocketUpgrade(r) {
		s.forwardWebSocket(w, r, t, targetPath)
		return
	}
	s.forwardHTTP(w, r, t, targetPath)
}

func (s *RelayServer) forwardHTTP(w http.ResponseWriter, r *http.Request, t *tunnel, targetPath string) {
	body, err := io.ReadAll(io.LimitReader(r.Body, maxHTTPBodyBytes+1))
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "read_body_failed"})
		return
	}
	if len(body) > maxHTTPBodyBytes {
		writeJSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "body_too_large"})
		return
	}

	headers := make(map[string][]string, len(r.Header))
	for k, vals := range r.Header {
		lk := strings.ToLower(k)
		if hopByHopHeaders[lk] || lk == "x-relay-token" {
			continue
		}
		cp := make([]string, len(vals))
		copy(cp, vals)
		headers[k] = cp
	}

	reqID := randomHex(12)
	respCh := make(chan RelayMessage, 1)

	t.mu.Lock()
	if t.closed {
		t.mu.Unlock()
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "pc_offline", "message": "Target PC is offline"})
		return
	}
	t.pending[reqID] = respCh
	t.mu.Unlock()

	defer func() {
		t.mu.Lock()
		delete(t.pending, reqID)
		t.mu.Unlock()
	}()

	reqMsg := RelayMessage{
		Type:    "http_req",
		ID:      reqID,
		Method:  r.Method,
		Path:    targetPath,
		Headers: headers,
	}
	if len(body) > 0 {
		reqMsg.BodyB64 = base64.StdEncoding.EncodeToString(body)
	}

	if err := t.sendJSON(reqMsg); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "pc_offline", "message": "Failed to send request to PC"})
		return
	}

	timer := time.NewTimer(httpForwardTimeout)
	defer timer.Stop()

	select {
	case resp, ok := <-respCh:
		if !ok {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": "pc_offline", "message": "PC disconnected before responding"})
			return
		}
		for k, vals := range resp.Headers {
			lk := strings.ToLower(k)
			if hopByHopHeaders[lk] || strings.HasPrefix(lk, "access-control-") {
				continue
			}
			for _, v := range vals {
				w.Header().Add(k, v)
			}
		}
		status := resp.Status
		if status < 100 || status > 599 {
			status = http.StatusBadGateway
		}
		var out []byte
		if resp.BodyB64 != "" {
			out, err = base64.StdEncoding.DecodeString(resp.BodyB64)
			if err != nil {
				writeJSON(w, http.StatusBadGateway, map[string]string{"error": "invalid_pc_response"})
				return
			}
		}
		w.WriteHeader(status)
		if len(out) > 0 && r.Method != http.MethodHead {
			_, _ = w.Write(out)
		}
	case <-timer.C:
		writeJSON(w, http.StatusGatewayTimeout, map[string]string{"error": "pc_timeout", "message": "Timed out waiting for PC response"})
	case <-r.Context().Done():
		return
	}
}

func (s *RelayServer) forwardWebSocket(w http.ResponseWriter, r *http.Request, t *tunnel, targetPath string) {
	conn, err := s.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	wsID := randomHex(12)
	sess := &wsSession{
		conn:   conn,
		closed: make(chan struct{}),
	}

	t.mu.Lock()
	if t.closed {
		t.mu.Unlock()
		sess.closeWith(websocket.CloseGoingAway, "pc offline")
		return
	}
	t.wsSessions[wsID] = sess
	t.mu.Unlock()

	headers := make(map[string][]string)
	for k, vals := range r.Header {
		lk := strings.ToLower(k)
		if lk == "authorization" || lk == "x-workspace-slug" || lk == "sec-websocket-protocol" {
			cp := make([]string, len(vals))
			copy(cp, vals)
			headers[k] = cp
		}
	}

	if err := t.sendJSON(RelayMessage{
		Type:    "ws_open",
		WSID:    wsID,
		Path:    targetPath,
		Headers: headers,
	}); err != nil {
		t.mu.Lock()
		delete(t.wsSessions, wsID)
		t.mu.Unlock()
		sess.closeWith(websocket.CloseGoingAway, "pc offline")
		return
	}

	defer func() {
		t.mu.Lock()
		delete(t.wsSessions, wsID)
		t.mu.Unlock()
		_ = t.sendJSON(RelayMessage{
			Type: "ws_close",
			WSID: wsID,
			Code: websocket.CloseNormalClosure,
		})
		sess.closeWith(websocket.CloseNormalClosure, "")
	}()

	for {
		msgType, data, err := conn.ReadMessage()
		if err != nil {
			var ce *websocket.CloseError
			if errors.As(err, &ce) {
				_ = t.sendJSON(RelayMessage{
					Type:   "ws_close",
					WSID:   wsID,
					Code:   ce.Code,
					Reason: ce.Text,
				})
			}
			return
		}
		isBinary := msgType == websocket.BinaryMessage
		payload := string(data)
		if isBinary {
			payload = base64.StdEncoding.EncodeToString(data)
		}
		if err := t.sendJSON(RelayMessage{
			Type:     "ws_msg",
			WSID:     wsID,
			IsBinary: isBinary,
			Data:     payload,
		}); err != nil {
			return
		}
	}
}

func randomHex(nBytes int) string {
	b := make([]byte, nBytes)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func constantTimeEqual(a, b string) bool {
	if len(a) == 0 || len(b) == 0 || len(a) != len(b) {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
