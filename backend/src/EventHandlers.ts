// StonkGiftEscrow event registrations. Gift bodies (Task 25) live in
// src/handlers/Gifts.ts; pot bodies (Task 26) in src/handlers/Pots.ts;
// the approved-token registry body (Task 38) in src/handlers/ApprovedTokens.ts.
import { indexer } from "envio";
import { onApprovedTokenSet } from "./handlers/ApprovedTokens";
import { onGiftClaimed, onGiftCreated, onGiftRefunded } from "./handlers/Gifts";
import {
  onPotClaimed,
  onPotContributionRefunded,
  onPotContributed,
  onPotCreated,
  onPotDisputeBondReclaimed,
  onPotMilestoneDisputed,
  onPotMilestoneProposed,
  onPotMilestoneRejected,
  onPotMilestoneResolved,
} from "./handlers/Pots";
import { onNameRegistered, onProfileUpdated } from "./handlers/Names";
import { onStockWishlisted } from "./handlers/Wishlists";

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "ApprovedTokenSet" },
  onApprovedTokenSet,
);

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
  onPotCreated,
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "PotContributed" },
  onPotContributed,
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "PotClaimed" },
  onPotClaimed,
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "PotContributionRefunded" },
  onPotContributionRefunded,
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "PotMilestoneProposed" },
  onPotMilestoneProposed,
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "PotMilestoneDisputed" },
  onPotMilestoneDisputed,
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "PotMilestoneResolved" },
  onPotMilestoneResolved,
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "PotMilestoneRejected" },
  onPotMilestoneRejected,
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "PotDisputeBondReclaimed" },
  onPotDisputeBondReclaimed,
);

indexer.onEvent(
  { contract: "StonkGiftEscrow", event: "StockWishlisted" },
  onStockWishlisted,
);

indexer.onEvent(
  { contract: "OkkotsNames", event: "NameRegistered" },
  onNameRegistered,
);

indexer.onEvent(
  { contract: "OkkotsNames", event: "ProfileUpdated" },
  onProfileUpdated,
);
