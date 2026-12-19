import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

export function NameDialog({ title, onClose, onName }: { title: string; onClose(): void; onName(name: string): void }) {
  const [name, setName] = useState("");
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xs">
        <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onName(name.trim()); }}>
          <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
          <Field>
            <FieldLabel htmlFor="person">Name</FieldLabel>
            <Input id="person" autoFocus required maxLength={80} autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <DialogFooter><Button type="submit" disabled={!name.trim()}>Confirm</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
