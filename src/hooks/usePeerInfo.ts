import { useMemo } from "react";
import type { Peer } from "../api/types";
import { clientIdToClientName } from "../consts";
import { getCountryFlagEmoji } from "../utils";

export function usePeerInfo(peer?: Peer) {
  const version = peer?.gossip?.version;
  const clientId = peer?.gossip?.client_id;
  const client = clientId != null ? clientIdToClientName[clientId] : undefined;
  const countryCode = peer?.gossip?.country_code;
  const countryFlag = getCountryFlagEmoji(countryCode);
  const cityName = peer?.gossip?.city_name;

  const info = useMemo(
    () => ({
      client,
      clientId,
      version,
      countryCode,
      countryFlag,
      cityName,
    }),
    [cityName, client, clientId, countryCode, countryFlag, version],
  );

  return info;
}
