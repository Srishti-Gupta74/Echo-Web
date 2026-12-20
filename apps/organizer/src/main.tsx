import { createRoot } from "react-dom/client";
import { readApprovedSession } from "./session";
import { Workspace } from "./Workspace";
import workshop from "./workshop.json";

const root = document.getElementById("root");
if (!root) throw new Error("Missing workspace container");

createRoot(root).render(<Workspace session={readApprovedSession(workshop)} />);
