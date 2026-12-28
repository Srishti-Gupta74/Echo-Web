import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Approval } from "../../publication";
import { feedback, openDemo } from "./publishing";
import { Workspace } from "./Workspace";

function App() {
  const [owner, setOwner] = useState<Approval>();
  const [error, setError] = useState("");
  useEffect(() => {
    openDemo()
      .then(setOwner)
      .catch((err) => setError(feedback(err)));
  }, []);
  if (error)
    return (
      <main>
        <p role="alert">{error}</p>
        <a href="/">Open the original demo</a>
        <button type="button" onClick={() => location.reload()}>
          Reload
        </button>
      </main>
    );
  if (!owner)
    return (
      <main>
        <p role="status">Opening your demo…</p>
      </main>
    );
  return <Workspace initial={owner} />;
}
const root = document.getElementById("root");
if (!root) throw new Error("Missing workspace container");
createRoot(root).render(<App />);
