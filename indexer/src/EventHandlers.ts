// StonkGiftEscrow event registrations. Bodies are stubs for the scaffold;
// the aggregate logic lands in Tasks 25 (gifts) and 26 (pots).
import { indexer } from "envio";

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "GiftCreated" },
  async () => {},
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "GiftClaimed" },
  async () => {},
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "GiftRefunded" },
  async () => {},
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "PotCreated" },
  async () => {},
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "PotContributed" },
  async () => {},
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "PotClaimed" },
  async () => {},
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "PotContributionRefunded" },
  async () => {},
);
