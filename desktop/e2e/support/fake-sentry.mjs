// The part of Sentry that the app uses, on 127.0.0.1: it takes envelopes and never answers
// with anything but "fine".
import { createServer } from "node:http";
import { gunzipSync } from "node:zlib";

const PROJECT = 1;

/** An envelope is a header line, then a header line and the content of each item. */
function readItems(envelope) {
  const items = [];
  let rest = envelope.subarray(envelope.indexOf("\n") + 1);
  while (rest.length > 0) {
    const end = rest.indexOf("\n");
    const header = JSON.parse(rest.subarray(0, end));
    rest = rest.subarray(end + 1);
    const length = header.length ?? rest.indexOf("\n");
    const size = length < 0 ? rest.length : length;
    items.push({ type: header.type, text: rest.subarray(0, size).toString() });
    rest = rest.subarray(size + 1);
  }
  return items;
}

export class FakeSentry {
  /** Everything that left the computer for Sentry, as text. */
  bodies = [];
  issues = [];
  logs = [];
  /** Parts of screen recordings: what they are about, and the recording itself. */
  recordings = [];

  async start() {
    this.server = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = Buffer.concat(chunks);
      const isZipped = request.headers["content-encoding"] === "gzip";
      if (request.url === `/api/${PROJECT}/envelope/`)
        this.#take(isZipped ? gunzipSync(body) : body);
      response.writeHead(200, { "content-type": "application/json" }).end("{}");
    });
    await new Promise((done) => this.server.listen(0, "127.0.0.1", done));
    const { port } = this.server.address();
    this.dsn = `http://0123456789abcdef0123456789abcdef@127.0.0.1:${port}/${PROJECT}`;
  }

  stop() {
    this.server.closeAllConnections();
    this.server.close();
  }

  #take(envelope) {
    this.bodies.push(envelope.toString());
    const items = readItems(envelope);
    for (const { type, text } of items) {
      if (type === "event") this.issues.push(JSON.parse(text));
      if (type === "log") this.logs.push(...JSON.parse(text).items);
    }
    const about = items.find((item) => item.type === "replay_event");
    const recording = items.find((item) => item.type === "replay_recording");
    if (about && recording)
      this.recordings.push({
        ...JSON.parse(about.text),
        content: recording.text,
      });
  }

  /** The issues of one title, with their tags. */
  tagsOf(title) {
    return this.issues.filter((i) => i.message === title).map((i) => i.tags);
  }

  /** The values of all logs with this text. */
  logged(body) {
    return this.logs
      .filter((log) => log.body === body)
      .map((log) =>
        Object.fromEntries(
          Object.entries(log.attributes).map(([name, { value }]) => [
            name,
            value,
          ]),
        ),
      );
  }
}
