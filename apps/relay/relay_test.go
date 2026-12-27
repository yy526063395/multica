package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gorilla/websocket"
)

func connectMockPC(t *testing.T, srvURL string, reg RelayMessage) (*websocket.Conn, RelayMessage) {
	t.Helper()
	wsURL := "ws" + strings.TrimPrefix(srvURL, "http") + "/pc/connect"
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("pc dial failed: %v", err)
	}
	reg.Type = "register"
	if err := conn.WriteJSON(reg); err != nil {
		t.Fatalf("pc register write failed: %v", err)
	}
	var resp RelayMessage
	if err := conn.ReadJSON(&resp); err != nil {
		t.Fatalf("pc register read failed: %v", err)
	}
	if resp.Type != "registered" {
		t.Fatalf("expected registered, got %+v", resp)
	}
	return conn, resp
}

func TestRelayHealthAndPairClaimOneTime(t *testing.T) {
	relay := NewRelayServer()
	srv := httptest.NewServer(relay.Handler())
	defer srv.Close()

	// Health before PC connects
	res, err := http.Get(srv.URL + "/health")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", res.StatusCode)
	}

	pcConn, reg := connectMockPC(t, srv.URL, RelayMessage{
		HostName:      "MacBook-Pro",
		WorkspaceSlug: "acme",
		WorkspaceName: "Acme Corp",
		AuthToken:     "jwt-abc",
	})
	defer pcConn.Close()

	// First claim succeeds
	body, _ := json.Marshal(map[string]string{"pairCode": reg.PairCode, "deviceName": "iPhone"})
	claimRes, err := http.Post(srv.URL+"/pair/claim", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer claimRes.Body.Close()
	if claimRes.StatusCode != http.StatusOK {
		t.Fatalf("expected 200, got %d", claimRes.StatusCode)
	}
	var claimed map[string]string
	if err := json.NewDecoder(claimRes.Body).Decode(&claimed); err != nil {
		t.Fatal(err)
	}
	if claimed["tunnelId"] != reg.TunnelID || claimed["relayToken"] != reg.RelayToken || claimed["workspaceSlug"] != "acme" || claimed["authToken"] != "jwt-abc" {
		t.Fatalf("unexpected claim payload: %+v", claimed)
	}

	// PC receives paired notification
	var pairedMsg RelayMessage
	if err := pcConn.ReadJSON(&pairedMsg); err != nil {
		t.Fatal(err)
	}
	if pairedMsg.Type != "paired" || pairedMsg.DeviceName != "iPhone" {
		t.Fatalf("expected paired notification, got %+v", pairedMsg)
	}

	// Second claim with same pairCode fails (one-time)
	claimRes2, err := http.Post(srv.URL+"/pair/claim", "application/json", bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	defer claimRes2.Body.Close()
	if claimRes2.StatusCode != http.StatusNotFound && claimRes2.StatusCode != http.StatusGone {
		t.Fatalf("expected 404/410 on reused pair code, got %d", claimRes2.StatusCode)
	}
}

func TestRelayHTTPForwardingAndAuth(t *testing.T) {
	relay := NewRelayServer()
	srv := httptest.NewServer(relay.Handler())
	defer srv.Close()

	pcConn, reg := connectMockPC(t, srv.URL, RelayMessage{HostName: "PC-1", WorkspaceSlug: "demo"})
	defer pcConn.Close()

	// Offline tunnel returns 502
	reqOffline, _ := http.NewRequest(http.MethodGet, srv.URL+"/t/nonexistent/api/me", nil)
	resOffline, err := http.DefaultClient.Do(reqOffline)
	if err != nil {
		t.Fatal(err)
	}
	_ = resOffline.Body.Close()
	if resOffline.StatusCode != http.StatusBadGateway {
		t.Fatalf("expected 502 for offline tunnel, got %d", resOffline.StatusCode)
	}

	// Missing/wrong relay token returns 401
	reqUnauth, _ := http.NewRequest(http.MethodGet, srv.URL+"/t/"+reg.TunnelID+"/api/me", nil)
	reqUnauth.Header.Set("X-Relay-Token", "wrong")
	resUnauth, err := http.DefaultClient.Do(reqUnauth)
	if err != nil {
		t.Fatal(err)
	}
	_ = resUnauth.Body.Close()
	if resUnauth.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401, got %d", resUnauth.StatusCode)
	}

	// Mock PC handles http_req
	go func() {
		var msg RelayMessage
		if err := pcConn.ReadJSON(&msg); err != nil {
			return
		}
		if msg.Type != "http_req" || msg.Method != "POST" || msg.Path != "/api/echo?foo=bar" {
			return
		}
		reqBody, _ := base64.StdEncoding.DecodeString(msg.BodyB64)
		_ = pcConn.WriteJSON(RelayMessage{
			Type:    "http_res",
			ID:      msg.ID,
			Status:  201,
			Headers: map[string][]string{"Content-Type": {"application/json"}},
			BodyB64: base64.StdEncoding.EncodeToString([]byte(`{"echo":"` + string(reqBody) + `"}`)),
		})
	}()

	req, _ := http.NewRequest(http.MethodPost, srv.URL+"/t/"+reg.TunnelID+"/api/echo?foo=bar", strings.NewReader("hello"))
	req.Header.Set("X-Relay-Token", reg.RelayToken)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	if res.StatusCode != 201 || string(raw) != `{"echo":"hello"}` {
		t.Fatalf("unexpected response: status=%d body=%s", res.StatusCode, string(raw))
	}
}

func TestRelayWebSocketForwarding(t *testing.T) {
	relay := NewRelayServer()
	srv := httptest.NewServer(relay.Handler())
	defer srv.Close()

	pcConn, reg := connectMockPC(t, srv.URL, RelayMessage{HostName: "PC-WS", WorkspaceSlug: "demo"})
	defer pcConn.Close()

	go func() {
		var openMsg RelayMessage
		if err := pcConn.ReadJSON(&openMsg); err != nil || openMsg.Type != "ws_open" {
			return
		}
		var dataMsg RelayMessage
		if err := pcConn.ReadJSON(&dataMsg); err != nil || dataMsg.Type != "ws_msg" {
			return
		}
		_ = pcConn.WriteJSON(RelayMessage{
			Type: "ws_msg",
			WSID: openMsg.WSID,
			Data: "ack:" + dataMsg.Data,
		})
	}()

	mobileWSURL := "ws" + strings.TrimPrefix(srv.URL, "http") + "/t/" + reg.TunnelID + "/ws?relay_token=" + reg.RelayToken
	mobileConn, _, err := websocket.DefaultDialer.Dial(mobileWSURL, nil)
	if err != nil {
		t.Fatalf("mobile ws dial failed: %v", err)
	}
	defer mobileConn.Close()

	if err := mobileConn.WriteMessage(websocket.TextMessage, []byte("ping-data")); err != nil {
		t.Fatal(err)
	}
	_, reply, err := mobileConn.ReadMessage()
	if err != nil {
		t.Fatal(err)
	}
	if string(reply) != "ack:ping-data" {
		t.Fatalf("expected ack:ping-data, got %s", string(reply))
	}
}
