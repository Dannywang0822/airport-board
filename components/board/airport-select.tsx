"use client";

import { useMemo, useState } from "react";
import { AIRPORTS, shortAirportName } from "@/lib/airports";
import type { AirportRecord } from "@/lib/types";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";

export function PeerSelect({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string; keywords: string }[];
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((item) => item.value === value) ?? options[0];

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            aria-label={label}
            className="airport-trigger h-auto min-h-11 rounded-[8px] border-0 px-3.5 shadow-none active:translate-y-0 hover:bg-[var(--elevated)]"
          />
        }
      >
        <span>{current?.label ?? "全部"}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(440px,calc(100vw-32px))] p-1 shadow-none">
        <Command>
          <CommandInput placeholder="城市、机场名或三字码" className="min-h-11" />
          <CommandList className="max-h-80">
            <CommandEmpty>没有匹配的机场</CommandEmpty>
            {options.map((item) => (
              <CommandItem
                key={item.value}
                value={`${item.keywords} ${item.label}`}
                onSelect={() => {
                  onChange(item.value);
                  setOpen(false);
                }}
                className="min-h-11 rounded-[8px]"
              >
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

export function AirportSelect({
  airport,
  onChange,
}: {
  airport: AirportRecord;
  onChange: (iata: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const options = useMemo(
    () => [...AIRPORTS].sort((a, b) => a.name.localeCompare(b.name, "zh-CN")),
    [],
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            className="airport-trigger h-auto min-h-11 rounded-[8px] border-0 px-3.5 shadow-none active:translate-y-0 hover:bg-[var(--elevated)]"
          />
        }
      >
        <span>{airport.name}</span>
        <span className="tabular secondary">{airport.iata}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-[min(440px,calc(100vw-32px))] p-1 shadow-none">
        <Command>
          <CommandInput placeholder="搜索机场或三字码" className="min-h-11" />
          <CommandList className="max-h-80">
            <CommandEmpty>没有匹配的机场</CommandEmpty>
            {options.map((item) => (
              <CommandItem
                key={item.iata}
                value={`${item.name} ${shortAirportName(item)} ${item.iata} ${item.province} ${item.english ?? ""}`}
                onSelect={() => {
                  onChange(item.iata);
                  setOpen(false);
                }}
                className="min-h-11 rounded-[8px]"
              >
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
                <span className="tabular secondary">{item.iata}</span>
                <span className="meta w-12 text-right">{item.province}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
