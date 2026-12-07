// Deep links that open a page inside a wallet app's built-in browser.

/** MetaMask and Coinbase Wallet dapp-browser links for `pageUrl`. */
export function walletDeepLinks(pageUrl: string): { metamask: string; coinbase: string } {
  return {
    metamask: "https://metamask.app.link/dapp/" + pageUrl.replace(/^[a-z][a-z0-9+.-]*:\/\//i, ""),
    coinbase: "https://go.cb-w.com/dapp?cb_url=" + encodeURIComponent(pageUrl),
  };
}
