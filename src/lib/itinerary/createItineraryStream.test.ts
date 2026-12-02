import { createRoot, flush } from "solid-js";
import { describe, expect, it } from "vite-plus/test";
import { createItineraryStream } from "./createItineraryStream";

const line = (event: unknown) => `data: ${JSON.stringify(event)}\n`;

/** A response whose body arrives as exactly these network chunks. */
const respond = (...chunks: string[]) => {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    }),
  );
};

const mount = () => createRoot((dispose) => ({ stream: createItineraryStream(), dispose }));

const skeleton = {
  type: "skeleton",
  title: "Porto in a day",
  stops: [
    { name: "Livraria Lello", key: "lello" },
    { name: "Ribeira", key: "ribeira" },
    { name: "Serralves", key: "serralves" },
  ],
};

describe("createItineraryStream", () => {
  // The store's writes are staged until a flush. A skeleton and the enrich
  // events behind it share a network chunk and are handled in one synchronous
  // loop, so an enrich that looked its stop up in `state.stops` found the
  // list still empty and was dropped.
  it("applies every event of one network chunk", async () => {
    const { stream, dispose } = mount();
    await stream.consumeSSE(
      respond(
        line(skeleton) +
          line({ type: "enrich", key: "lello", place_id: "p1", image_url: "lello.jpg" }) +
          line({ type: "enrich", index: 1, rating: 4.6 }) +
          // The same stop again: enriched once, counted once.
          line({ type: "enrich", key: "lello", rating: 4.8 }) +
          line({ type: "enrich", key: "nobody", rating: 1 }) +
          line({ type: "done" }),
      ),
    );
    flush();

    expect(stream.state.title).toBe("Porto in a day");
    expect(stream.state.stops.map((s) => s.name)).toEqual([
      "Livraria Lello",
      "Ribeira",
      "Serralves",
    ]);
    expect(stream.state.stops[0]).toMatchObject({
      placeId: "p1",
      imageUrl: "lello.jpg",
      rating: 4.8,
      enriched: true,
    });
    expect(stream.state.stops[1]).toMatchObject({ rating: 4.6, enriched: true });
    expect(stream.state.stops[2].enriched).toBe(false);
    expect(stream.state.enrichedCount).toBe(2);
    expect(stream.state.phase).toBe("done");
    dispose();
  });

  it("finds a stop by the place id an earlier event of the same chunk gave it", async () => {
    const { stream, dispose } = mount();
    await stream.consumeSSE(
      respond(
        line(skeleton) +
          line({ type: "enrich", key: "ribeira", place_id: "p2" }) +
          line({ type: "enrich", place_id: "p2", image_url: "ribeira.jpg" }),
      ),
    );
    flush();

    expect(stream.state.stops[1]).toMatchObject({ placeId: "p2", imageUrl: "ribeira.jpg" });
    expect(stream.state.enrichedCount).toBe(1);
    dispose();
  });

  it("gives the same result when the events arrive one chunk at a time", async () => {
    const { stream, dispose } = mount();
    await stream.consumeSSE(
      respond(
        line(skeleton),
        line({ type: "enrich", key: "lello", place_id: "p1" }),
        // A line split across two chunks is one event.
        line({ type: "enrich", key: "lello", rating: 4.8 }).slice(0, 20),
        line({ type: "enrich", key: "lello", rating: 4.8 }).slice(20),
      ),
    );
    flush();

    expect(stream.state.stops[0]).toMatchObject({ placeId: "p1", rating: 4.8, enriched: true });
    expect(stream.state.enrichedCount).toBe(1);
    dispose();
  });

  it("patches a stop in place, so the row a list renders stays the same row", async () => {
    const { stream, dispose } = mount();
    stream.setSkeleton({ stops: [{ name: "Livraria Lello", key: "lello" }] });
    flush();
    const row = stream.state.stops[0];
    stream.enrich({ key: "lello", imageUrl: "lello.jpg" });
    flush();

    expect(stream.state.stops[0]).toBe(row);
    expect(row.imageUrl).toBe("lello.jpg");
    dispose();
  });

  it("closes a stream that ended without saying so, and leaves a failed one failed", async () => {
    const open = mount();
    await open.stream.consumeSSE(respond(line(skeleton)));
    flush();
    expect(open.stream.state.phase).toBe("done");
    open.dispose();

    const failed = mount();
    await failed.stream.consumeSSE(
      respond(line(skeleton) + line({ type: "error", message: "No places found." })),
    );
    flush();
    expect(failed.stream.state.phase).toBe("error");
    expect(failed.stream.state.error).toBe("No places found.");
    failed.dispose();
  });
});
