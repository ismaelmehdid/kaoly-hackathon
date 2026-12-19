import { Check, Copy } from "lucide-react";
import { type ElementType, type MouseEvent, useState } from "react";
import { toast } from "sonner";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupTextarea } from "@/components/ui/input-group";
import { Tip } from "@/components/tip";

// Embedded browsers block the clipboard API: copy from a selected field there.
function copyBySelection(near: HTMLElement, value: string) {
  const field = document.createElement("textarea");
  field.value = value;
  near.after(field); // beside the button, so an open dialog lets it take the focus
  field.select();
  const done = document.execCommand("copy");
  field.remove();
  near.focus();
  return done;
}

export function useCopy() {
  const [copied, setCopied] = useState(false);
  const copy = async (event: MouseEvent<HTMLElement>, value: string) => {
    const button = event.currentTarget;
    const done = await navigator.clipboard?.writeText(value).then(() => true, () => false);
    if (!done && !copyBySelection(button, value)) return void toast.error("Copy failed");
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return { copied, copy };
}

export function CopyField({ id, label, value, wrap }: { id?: string; label: string; value: string; wrap?: boolean }) {
  const { copied, copy } = useCopy();
  const Control: ElementType = wrap ? InputGroupTextarea : InputGroupInput;
  return (
    <InputGroup>
      <Control id={id} aria-label={label} readOnly value={value} className="text-muted-foreground" />
      <InputGroupAddon align="inline-end">
        <Tip text={copied ? "Copied" : "Copy"}>
          <InputGroupButton size="icon-xs" aria-label={`Copy ${label}`} onClick={(e) => copy(e, value)}>
            {copied ? <Check /> : <Copy />}
          </InputGroupButton>
        </Tip>
      </InputGroupAddon>
    </InputGroup>
  );
}
