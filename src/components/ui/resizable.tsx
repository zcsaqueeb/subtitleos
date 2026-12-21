import { GripVertical } from "lucide-react";
import { Group, Panel, Separator } from "react-resizable-panels";

import { cn } from "@/lib/utils";

// react-resizable-panels v4 does not emit `data-panel-group-direction`
// anymore — it exposes the resolved orientation on each Separator through
// `aria-orientation` ("vertical" divider inside a horizontal group,
// "horizontal" bar inside a vertical group). The visual styles for both
// orientations live in styles.css under `.resizable-handle`.

const ResizablePanelGroup = ({ className, ...props }: React.ComponentProps<typeof Group>) => (
  <Group className={cn("flex h-full w-full", className)} {...props} />
);

const ResizablePanel = Panel;

const ResizableHandle = ({
  withHandle,
  className,
  ...props
}: React.ComponentProps<typeof Separator> & {
  withHandle?: boolean;
}) => (
  <Separator className={cn("resizable-handle", className)} {...props}>
    {withHandle && (
      <div className="resizable-grip">
        <GripVertical className="h-2.5 w-2.5" />
      </div>
    )}
  </Separator>
);

export { ResizablePanelGroup, ResizablePanel, ResizableHandle };
