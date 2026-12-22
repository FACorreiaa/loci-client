import { Show } from "solid-js";
import { Title, Meta } from "@solidjs/meta";
import { useNavigate, useParams } from "@solidjs/router";
import { PenLine, Trash2 } from "~/ui/icons";
import { Button } from "~/ui/button";
import PostFeed from "~/components/boards/PostFeed";
import SanctionBanner from "~/components/boards/SanctionBanner";
import { confirmDelete, useBoardsSession } from "~/components/boards/session";
import { boardsErrorMessage, useBoard, useDeleteBoard } from "~/lib/api/boards";
import { profilePath } from "~/lib/api/social";
import { showToast } from "~/lib/toast-store";

export default function BoardPage() {
  const params = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const session = useBoardsSession();
  const boardQuery = useBoard(() => params.slug);
  const board = () => (boardQuery.isSuccess ? boardQuery.data : undefined);
  const del = useDeleteBoard();

  const onDelete = () =>
    confirmDelete("board and every post in it", () => {
      del
        .mutate(params.slug)
        .then(() => {
          navigate("/boards");
        })
        .catch((err) => {
          showToast({ id: "boards-delete", title: boardsErrorMessage(err) });
        });
    });

  return (
    <main class="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <Title>{`${board()?.name ?? params.slug} · Boards · Lugarly`}</Title>
      <Show when={board()?.description}>{(d) => <Meta name="description" content={d()} />}</Show>
      <a href="/boards" class="text-sm text-muted-foreground hover:text-foreground">
        ← Boards
      </a>

      <Show when={boardQuery.isError}>
        <section class="loci-card mx-auto mt-6 max-w-lg p-8 text-center">
          <h1 class="text-2xl">No board here</h1>
          <p class="mt-2 text-muted-foreground">
            It may have been closed, or the address is wrong.
          </p>
          <Button as="a" href="/boards" class="mt-6">
            All boards
          </Button>
        </section>
      </Show>

      <Show when={board()}>
        {(b) => (
          <>
            <header class="mb-6 mt-2 flex flex-wrap items-start justify-between gap-3">
              <div class="min-w-0">
                <h1 class="text-3xl">{b().name}</h1>
                <Show when={b().description}>
                  <p class="mt-1 text-muted-foreground">{b().description}</p>
                </Show>
                <p class="mt-1 text-xs text-muted-foreground">
                  /boards/{b().slug}
                  <Show when={b().createdBy}>
                    {(u) => (
                      <>
                        {" · opened by "}
                        <a href={profilePath(u()) ?? "#"} class="hover:underline">
                          {u().displayName}
                        </a>
                      </>
                    )}
                  </Show>
                </p>
              </div>
              <div class="flex gap-2">
                <Show when={session.isAdmin()}>
                  <Button variant="outline" size="sm" onClick={onDelete} disabled={del.isPending}>
                    <Trash2 class="mr-1 h-4 w-4" aria-hidden="true" />
                    Delete board
                  </Button>
                </Show>
                <Show when={!session.sanction()}>
                  <Button
                    as="a"
                    href={
                      session.signedIn()
                        ? `/boards/${encodeURIComponent(b().slug)}/submit`
                        : "/auth/signin"
                    }
                    size="sm"
                  >
                    <PenLine class="mr-1 h-4 w-4" aria-hidden="true" />
                    Post
                  </Button>
                </Show>
              </div>
            </header>

            <SanctionBanner sanction={session.sanction()} />

            <PostFeed slug={b().slug} session={session} empty="No posts here yet. Be the first." />
          </>
        )}
      </Show>
    </main>
  );
}
