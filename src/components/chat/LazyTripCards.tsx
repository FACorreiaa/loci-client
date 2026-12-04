import { lazy, Loading, type Component } from "solid-js";
import type { BoundTripActionCardProps } from "./BoundTripActionCard";
import type { TripEditCardProps } from "./TripEditCard";
import type { TripNoticeProps } from "./TripNotice";
import type { TripPickCardProps } from "./TripPickCard";

export type { TripNoticeData } from "./TripNotice";

const EditCard = lazy(() => import("./TripEditCard"));
const PickCard = lazy(() => import("./TripPickCard"));
const Notice = lazy(() => import("./TripNotice"));
const BoundCard = lazy(() => import("./BoundTripActionCard"));

// The trip-edit cards, loaded only when a trip turn draws one: most chats never
// do, so the routes that mount them do not pay for them up front. Each has its
// own Loading, so a load never suspends the thread around it.

export const TripEditCard: Component<TripEditCardProps> = (props) => (
  <Loading>
    <EditCard {...props} />
  </Loading>
);

export const TripPickCard: Component<TripPickCardProps> = (props) => (
  <Loading>
    <PickCard {...props} />
  </Loading>
);

export const TripNotice: Component<TripNoticeProps> = (props) => (
  <Loading>
    <Notice {...props} />
  </Loading>
);

export const BoundTripActionCard: Component<BoundTripActionCardProps> = (props) => (
  <Loading>
    <BoundCard {...props} />
  </Loading>
);
