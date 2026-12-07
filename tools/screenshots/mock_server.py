"""Mock Durak server for design screenshots (tools/README.md): serves web/ and /assets like the real server,
with the same Content-Security-Policy, and plays one scripted scene over the WebSocket, so every screen can be shown
without three players. Not a game: it only sends messages, nothing is played.

usage: python3 mock_server.py <repo> <port> <scene>    scene: login | lobby | game | game_defend | durak | gameover
Extra routes (used by shoot.sh): /set-theme/<id> stores a design in the browser,
/set-card-set/<design>/<set> the deck (Settings → Cards) of that card set.
"""
import asyncio, base64, hashlib, json, mimetypes, os, sys

REPO, PORT, SCENARIO = sys.argv[1], int(sys.argv[2]), sys.argv[3]
WEB = os.path.join(REPO, 'web')
CSP = ("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; "
       "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'\r\n") if os.environ.get('CSP', '1') == '1' else ''
ASSETS = os.path.join(REPO, 'Client', 'resources')

def card(suit, rank):  # suit: clubs0 spades1 diamonds2 hearts3; rank 0='2' .. 12='ace'
    return suit * 13 + rank

PLAYERS = {"1": "Luffy", "2": "Zoro", "3": "Nami", "4": "Danil"}

def msgs():
    out = [(12, {"code": "K7QF3M", "ranked": False, "open": True}),
           (3, {"player_names": PLAYERS, "durak": 0, "accounts": []})]
    if SCENARIO == 'lobby':
        out += [(7, {"players": [2, 3]}), (6, {"state": 0})]
        out += [('sleep', 1.0), (3, {"player_names": {**PLAYERS, "5": "Law"}, "durak": 0, "accounts": []}),
                (7, {"players": [2, 3, 5]}), ('sleep', 0.3), (25, {"player": 3, "text": "Shambles!"})]
    elif SCENARIO in ('game', 'game_defend'):
        me_defends = SCENARIO == 'game_defend'
        out += [(6, {"state": 1}),
                (2, {"hand": [card(3, 12), card(0, 4), card(1, 9), card(2, 2), card(3, 5), card(1, 0)],
                     "middle_cards": {"0": card(0, 7), "6": card(0, 10), "1": card(2, 5)},
                     "draw_pile_cards": 18, "trump_card": card(3, 3), "trump_suit": 3,
                     "opponent_cards": {"1": 6, "2": 5, "3": 6, "4": 4}}),
                (4, {"defender": 1 if me_defends else 2, "attackers": [4, 3] if me_defends else [1, 3], "idle": [4] if not me_defends else [2]}),
                (5, {"ok": not me_defends, "pick_up": me_defends, "pass_on": False}),
                (25, {"player": 2, "text": "Nothing happened."})]
    elif SCENARIO in ('durak', 'gameover'):
        out[1] = (3, {"player_names": PLAYERS, "durak": 1 if SCENARIO == 'durak' else 2, "durak_name": "Zoro", "accounts": []})
        out += [(6, {"state": 4 if SCENARIO == 'durak' else 3})]
    return out

def frame(text):
    data = text.encode()
    n = len(data)
    head = bytes([0x81]) + (bytes([n]) if n < 126 else bytes([126]) + n.to_bytes(2, 'big'))
    return head + data

async def read_frame(reader):
    b1, b2 = await reader.readexactly(2)
    n = b2 & 0x7f
    if n == 126: n = int.from_bytes(await reader.readexactly(2), 'big')
    elif n == 127: n = int.from_bytes(await reader.readexactly(8), 'big')
    mask = await reader.readexactly(4) if b2 & 0x80 else b'\0\0\0\0'
    data = bytes(c ^ mask[i % 4] for i, c in enumerate(await reader.readexactly(n)))
    return b1 & 0x0f, data

async def handle(reader, writer):
    try:
        request = (await reader.readuntil(b'\r\n\r\n')).decode()
    except Exception:
        writer.close(); return
    line, *headers = request.split('\r\n')
    path = line.split(' ')[1].split('?')[0]
    hdr = {h.split(':', 1)[0].lower(): h.split(':', 1)[1].strip() for h in headers if ':' in h}
    if path == '/ws':
        accept = base64.b64encode(hashlib.sha1((hdr['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest()).decode()
        writer.write(f'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {accept}\r\n\r\n'.encode())
        await read_frame(reader)  # session hello
        writer.write(frame(json.dumps({"session": "x" * 32, "client_id": 4, "resumed": False})))
        try:
            if SCENARIO != 'login':
                for t, c in msgs():
                    if t == 'sleep': await writer.drain(); await asyncio.sleep(c); continue
                    writer.write(frame(json.dumps({"message_type": t, "content": c})))
        except ConnectionError:
            writer.close(); return  # the browser was already gone
        await writer.drain()
        try:
            while True:
                op, _ = await read_frame(reader)
                if op == 8: break
        except Exception:
            pass
        writer.close(); return
    if path == '/config.json':
        body, mime = b'{"accounts": null}', 'application/json'
    elif path.startswith('/set-theme/'):
        theme = path.rsplit('/', 1)[1]
        body = f'<script>localStorage.setItem("durak.theme", {json.dumps(theme)})</script>'.encode()
        mime = 'text/html'
    elif path.startswith('/set-card-set/'):
        _, _, theme, card_set = path.split('/', 3)
        body = f'<script>localStorage.setItem("durak.deck", {json.dumps(theme + ":" + card_set)})</script>'.encode()
        mime = 'text/html'
    else:
        if path == '/': path = '/index.html'
        root, rel = (ASSETS, path[len('/assets/'):]) if path.startswith('/assets/') else (WEB, path[1:])
        from urllib.parse import unquote
        full = os.path.realpath(os.path.join(root, unquote(rel)))
        if not full.startswith(os.path.realpath(root)) or not os.path.isfile(full):
            writer.write(b'HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n'); await writer.drain(); writer.close(); return
        body = open(full, 'rb').read()
        mime = mimetypes.guess_type(full)[0] or 'application/octet-stream'
        if full.endswith('.js'): mime = 'text/javascript'
    csp = '' if path.startswith(('/set-theme/', '/set-card-set/')) else CSP
    writer.write(f'HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\n{csp}Content-Length: {len(body)}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n'.encode() + body)
    await writer.drain(); writer.close()

async def main():
    server = await asyncio.start_server(handle, '127.0.0.1', PORT)
    async with server: await server.serve_forever()

asyncio.run(main())
