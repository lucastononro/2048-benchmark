import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import "./index.css";
import App from "./App";
import Configure from "./pages/Configure";
import Live from "./pages/Live";
import Leaderboard from "./pages/Leaderboard";
import RunsList from "./pages/RunsList";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<App />}>
          <Route path="/" element={<Configure />} />
          <Route path="/runs" element={<RunsList />} />
          <Route path="/runs/:runId" element={<Live />} />
          <Route path="/leaderboard" element={<Leaderboard />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>
);
