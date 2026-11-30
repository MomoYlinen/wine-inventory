// Public values only (the publishable key is meant to be public).
// Production values are filled in at deploy time (Task 10).
(function () {
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  window.WINE = local
    ? {
      supabaseUrl: "http://127.0.0.1:54321",
      publishableKey: "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH",
      functionUrl: "http://127.0.0.1:54321/functions/v1/wine-mcp",
    }
    : {
      supabaseUrl: "https://YOUR-PROJECT-REF.supabase.co",
      publishableKey: "YOUR-PUBLISHABLE-KEY",
      functionUrl: "https://YOUR-PROJECT-REF.supabase.co/functions/v1/wine-mcp",
    };
})();
