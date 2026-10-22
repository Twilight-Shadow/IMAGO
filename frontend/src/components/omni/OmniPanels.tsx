"use client";

import type { OmniState } from "@/lib/use-omni";
import { PipelineSection } from "../SidebarParts";
import { OmniEvidencePanel } from "./OmniEvidencePanel";
import { OmniPipelinePanel } from "./OmniPipelinePanel";

/** Omni-SimpleMem beside the conversation, laid out like MIRA-MEM's: the pipeline above the evidence. */
export function OmniChatPanel({ omni }: { omni: OmniState }) {
  return <div className="flex h-full flex-col bg-ink-900">
    <PipelineSection steps={{ ...omni.pipeline }} idle={!omni.job}><OmniPipelinePanel state={omni.pipeline} /></PipelineSection>
    <div className="min-h-0 flex-1 overflow-y-auto scroll-dark px-5 pb-4 pt-3">
      <OmniEvidencePanel memory={omni.structure} index={omni.index} run={omni.evidence} hovered={omni.hovered} onHover={omni.setHovered} />
    </div>
  </div>;
}
