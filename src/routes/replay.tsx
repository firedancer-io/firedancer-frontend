import { createFileRoute, lazyRouteComponent } from "@tanstack/react-router";
import { Spinner } from "@radix-ui/themes";

export const Route = createFileRoute("/replay")({
  component: lazyRouteComponent(() => import("../features/Replay")),
  pendingComponent: () => <Spinner />,
});
