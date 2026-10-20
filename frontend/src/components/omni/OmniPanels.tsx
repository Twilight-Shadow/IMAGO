"use client";

import { useState } from "react";
import type { OmniState } from "@/lib/use-omni";
import { EmptyArchitecture, PipelineSection, ViewTabs } from "../SidebarParts";
import { OmniArchitecturePanel } from "./OmniArchitecturePanel";
import { OmniEvidencePanel } from "./OmniEvidencePanel";
import { OmniImportPanel } from "./OmniImportPanel";
import { OmniPipelinePanel } from "./OmniPipelinePanel";

type View = "import" | "architecture" | "evidence";
const VIEWS: { id: View; label: string }[] = [{ id: "import", label: "Import" }, { id: "architecture", label: "Memory Architecture" }, { id: "evidence", label: "Evidence" }];

/** Sidebar of the Omni-SimpleMem workspace, laid out like MIRA-MEM's. */
export function OmniPanels({ omni }: { omni: OmniState }) {
  const [view, setView] = useState<View>("architecture");
  const { structure, index } = omni;
  return <>
    <PipelineSection steps={{ ...omni.pipeline }} idle={!omni.job}><OmniPipelinePanel state={omni.pipeline} /></PipelineSection>
    <div className="flex min-h-0 flex-1 flex-col">
      <ViewTabs views={VIEWS} view={view} onChange={setView} />
      <div className="min-h-0 flex-1 overflow-y-auto scroll-dark px-5 pb-4 pt-3">
        {view === "import" && <OmniImportPanel omni={omni} />}
        {view === "architecture" && (structure && index ? <OmniArchitecturePanel key={structure.memory.id} memory={structure} index={index} />
          : <EmptyArchitecture tabs={["Overview", "Events", "Units", "Graph"]} />)}
        {view === "evidence" && <OmniEvidencePanel memory={structure} index={index} run={omni.evidence} hovered={omni.hovered} onHover={omni.setHovered} />}
      </div>
    </div>
  </>;
}
