// StonkGiftEscrow event registrations. Gift bodies (Task 25) live in
// src/handlers/Gifts.ts; pot bodies are stubs until Task 26.
import { indexer } from "envio";
import { onGiftClaimed, onGiftCreated, onGiftRefunded } from "./handlers/Gifts";

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "GiftCreated" },
  onGiftCreated,
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "GiftClaimed" },
  onGiftClaimed,
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "GiftRefunded" },
  onGiftRefunded,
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
