"use client";

import { useState } from "react";
import { useFormStatus } from "react-dom";
import { assignComplaint, createComplaint, reviewComplaint } from "@/app/(dashboard)/admin/complaints/actions";
import { appointmentTimeSlots, preferredAppointmentSelection } from "@/lib/appointments";
import { priorities, sources, titleCase, type ComplaintRow } from "@/lib/phase2";
import type { InspectionAssignmentDefect } from "@/lib/fire-safety-assignment";

import { ComplaintBlockSelect, type BlockChoices } from "./complaint-block-select";

type ComplaintFormProps = {
  blocks: BlockChoices;
  complaint?: ComplaintRow;
  mode: "create" | "review";
};

// These are shared external facilities, so they deliberately do not belong to
// a residential block. Keep the labels exactly as staff use them onsite.
const externalAreas = ["Bungalow XA3/X3", "Futsal", "Car Park", "Gazebo", "KLG Security Main Post", "Commercial Centre", "Gymnasium", "Outdoor Exercise Station", "Substation PE45/46"];

// Keep the original shared-building locations as well as the external
// facilities. The external-area change must not remove existing Common Area
// choices used for complaints inside Blocks A–D.
const commonAreaLocations = ["Balcony", "Corridor", "Common Bathroom", "Visitor Room", "Drying Area", "Lobby", "Lobby · Male Toilet", "Lobby · Female Toilet", "Lift", "Staircase", "Utility Room", "Pantry", "Kitchen Block C", "Kitchen Block D", "Other", ...externalAreas];

export function ComplaintForm({ blocks, complaint, mode }: ComplaintFormProps) {
  const action = mode === "create" ? createComplaint : reviewComplaint.bind(null, complaint!.id);
  const existingArea = externalAreas.find(area => complaint?.room_no === area || complaint?.room_no.startsWith(`${area} · `));
  const [locationType, setLocationType] = useState(existingArea ? "external" : "block");
  const [area, setArea] = useState(existingArea || "");
  const [room, setRoom] = useState(existingArea ? (complaint?.room_no.slice(existingArea.length).replace(/^ · /, "") || "") : (complaint?.room_no || ""));
  return (
    <form action={action} className="panel form-grid operational-form">
      {complaint && ["google_form", "flex"].includes(complaint.source) ? <input type="hidden" name="source" value={complaint.source}/> : <label className="field"><span>Source</span><select name="source" defaultValue={complaint?.source || "manual"}>{sources.filter(source => !["google_form", "flex"].includes(source)).map((source) => <option key={source} value={source}>{titleCase(source)}</option>)}</select></label>}
      <label className="field"><span>Location type</span><select value={locationType} onChange={event => setLocationType(event.target.value)}><option value="block">Block</option><option value="external">External Area</option></select></label>
      {locationType === "block" && <label className="field"><span>Block *</span><ComplaintBlockSelect source={blocks} defaultId={complaint?.block?.id}/></label>}
      {locationType === "external" && <label className="field"><span>External Area *</span><select required value={area} onChange={event => setArea(event.target.value)}><option value="">Choose location</option>{externalAreas.map(value => <option key={value}>{value}</option>)}</select></label>}
      <label className="field"><span>Room / Location {locationType === "block" ? "*" : "(optional)"}</span><input list="complaint-block-locations" required={locationType === "block"} value={room} onChange={event => setRoom(event.target.value)}/></label>
      <datalist id="complaint-block-locations">{commonAreaLocations.filter(value => !externalAreas.includes(value)).map(value => <option key={value} value={value}/>)}</datalist>
      <input type="hidden" name="room" value={locationType === "external" ? `${area}${room.trim() ? ` · ${room.trim()}` : ""}` : room}/>
      <input type="hidden" name="category" value={complaint?.category || (locationType === "external" ? "Common Area" : "Room Maintenance")}/>
      <label className="field"><span>Complainant name</span><input name="name" defaultValue={complaint?.complainant_name || ""}/></label>
      <label className="field"><span>Contact</span><input name="contact" defaultValue={complaint?.complainant_contact || ""}/></label>
      <label className="field"><span>Priority *</span><select name="priority" required defaultValue={complaint?.priority || "normal"}>{priorities.map((priority) => <option key={priority} value={priority}>{titleCase(priority)}</option>)}</select></label>
      <label className="field field-wide"><span>Description *</span><textarea name="description" required rows={5} defaultValue={complaint?.description}/></label>
      <div className="field-wide"><button className="button" type="submit">{mode === "create" ? "Save complaint" : "Save review"}</button></div>
    </form>
  );
}

const defectOptions = {
  Room: {
    "Door Handle": ["Loose", "Broken", "Missing", "Rusty"],
    "Door Closer": ["Loose", "Broken", "Missing"],
    "Door Lock / Key": ["Loose", "Broken", "Key Missing", "Rusty", "Stuck"],
    "Ceiling Fan": ["Noisy", "No Power", "Shaking"],
    "Air Conditioning": ["Not Cool", "No Power", "Leaking", "Remote Malfunction"],
    Lighting: ["Not Working", "Broken"],
    Divan: ["Broken", "Missing"], Headboard: ["Broken", "Missing"], Mattress: ["Broken", "Missing"],
    "Study Table": ["Broken", "Missing", "Bloated"], "Utility Table": ["Broken", "Missing", "Bloated"],
    Chair: ["Broken", "Missing"], Bookshelf: ["Broken", "Missing", "Bloated"], Wardrobe: ["Broken", "Missing", "Bloated"],
    Curtain: ["Broken", "Missing", "Dirty"], "Curtain Hook / Holder": ["Broken", "Missing"],
    Floor: ["Water Mark", "Leaking", "Vinyl Tiles Broken"], Wall: ["Water Seepage", "Mouldy", "Near Window", "Near Door", "Near Bathroom"],
    Ceiling: ["Broken", "Gap", "Detached", "Leaking", "Mouldy"],
    "Shoe Rack": ["Broken", "Loose", "Detached"],
    "Switch / Socket": ["No Power Supply", "Burnt", "Loose", "Detached"],
    "Floor Trap": ["Clogged"], "Toilet Bowl": ["Clogged"], "Sink": ["Clogged"],
    "Flushing System": ["Faulty"], "Pipe": ["Leaking", "Loose"],
    Other: ["Other"],
  },
  Bathroom: {
    "Door Knob": ["Loose", "Broken", "Cannot Open", "Stuck"], "Water Tap / Sink Tap": ["Leaking", "Broken", "Slow Pressure"],
    "Shower Valve": ["Leaking", "Broken", "Slow Pressure"], "Toilet Seat": ["Dirty", "Broken"],
    "Flexible Hose": ["Leaking", "Broken"],
    Ceiling: ["Broken", "Gap", "Detached", "Leaking", "Mouldy"],
    "Shoe Rack": ["Broken", "Loose", "Detached"],
    "Switch / Socket": ["No Power Supply", "Burnt", "Loose", "Detached"],
    "Floor Trap": ["Clogged"], "Toilet Bowl": ["Clogged"], "Sink": ["Clogged"],
    "Flushing System": ["Faulty"], "Pipe": ["Leaking", "Loose"],
    Lighting: ["Not Working", "Broken"], Other: ["Other"],
  },
  "Common Area": {
    Fridge: ["Not Cold", "Not Working", "Leaking"],
    "Fridge Lock": ["Broken", "Loose", "Detached", "Cannot Lock"],
    Ceiling: ["Broken", "Gap", "Detached", "Leaking", "Mouldy"],
    "Shoe Rack": ["Broken", "Loose", "Detached"],
    "Switch / Socket": ["No Power Supply", "Burnt", "Loose", "Detached"],
    "Floor Trap": ["Clogged"], "Toilet Bowl": ["Clogged"], "Sink": ["Clogged"],
    "Flushing System": ["Faulty"], "Pipe": ["Leaking", "Loose"],
    "Door Lock / Key": ["Loose", "Broken", "Key Missing", "Rusty", "Stuck"],
    Lighting: ["Not Working", "Broken"], "Water Leakage": ["Leaking"], Other: ["Other"],
  },
} as const;

const detailedLocations = ["Corridor", "Common Bathroom", "Drying Area", "Pantry", "Utility Room", "Visitor Room", "Lobby", "Balcony"];

type DefectArea = keyof typeof defectOptions;

function AssignmentSubmitButton({ defectCount }: { defectCount: number }) {
  const { pending } = useFormStatus();
  return <button className="button assignment-submit" type="submit" disabled={pending} aria-busy={pending}>{pending ? "Assigning…" : `Assign ${defectCount} Defect${defectCount === 1 ? "" : "s"} to Maintenance`}</button>;
}

type ConfirmedDefect = {
  key: number;
  area: DefectArea;
  item: string;
  issue: string;
  note: string;
  location: string;
  block: string;
  level: string;
  wing: string;
};

function newDefect(key: number, area: DefectArea = "Room", location = ""): ConfirmedDefect {
  const item = Object.keys(defectOptions[area])[0];
  const issue = (defectOptions[area][item as keyof (typeof defectOptions)[typeof area]] as readonly string[])[0];
  return { key, area, item, issue, note: "", location, block: "", level: "", wing: "" };
}

type AssignmentFormProps = {
  complaintId: string;
  eligible: { id: string; full_name: string }[];
  requiresAppointment?: boolean;
  existingCount?: number;
  source?: string;
  roomAccess?: string | null;
  preferredDate?: string | null;
  preferredTime?: string | null;
  externalArea?: string | null;
  initialInspectionDefect?: InspectionAssignmentDefect;
};

export function AssignmentForm({ complaintId, eligible, requiresAppointment = false, existingCount = 0, source, roomAccess, preferredDate, preferredTime, externalArea, initialInspectionDefect }: AssignmentFormProps) {
  const action = assignComplaint.bind(null, complaintId);
  const matchedExternalArea = externalAreas.find((area) => externalArea === area || externalArea?.startsWith(`${area} · `));
  const defaultArea: DefectArea = matchedExternalArea ? "Common Area" : "Room";
  const inspectionDefect = existingCount === 0 ? initialInspectionDefect : undefined;
  const assignmentOptions: Record<DefectArea, Record<string, readonly string[]>> = {
    ...defectOptions,
    "Common Area": inspectionDefect ? { ...defectOptions["Common Area"], [inspectionDefect.item]: ["Other"] } : defectOptions["Common Area"],
  };
  const [defects, setDefects] = useState<ConfirmedDefect[]>(() => [inspectionDefect ? {
    ...newDefect(1, "Common Area", inspectionDefect.location),
    item: inspectionDefect.item, issue: "Other", note: inspectionDefect.note,
  } : newDefect(existingCount + 1, defaultArea, matchedExternalArea)]);
  const updateDefect = (key: number, change: Partial<ConfirmedDefect>) => setDefects((current) => current.map((defect) => {
    if (defect.key !== key) return defect;
    const next = { ...defect, ...change };
    if (change.area) {
      next.item = Object.keys(assignmentOptions[change.area])[0];
      next.issue = assignmentOptions[change.area][next.item][0];
    }
    if (change.item && !change.area) {
      next.issue = assignmentOptions[next.area][change.item][0];
    }
    return next;
  }));
  const preferredAppointment = preferredAppointmentSelection(source, roomAccess, preferredDate, preferredTime);
  return (
    <form action={action} className="form-grid">
      <div className="field field-wide assignment-confirmation">
        <h4>Confirmed defects for maintenance</h4>
        <p className="subtle">Add every verified defect in this complaint first. Maintenance will receive the complete defect list. You can add up to 10 defects.</p>
      </div>
      <div className="field field-wide assignment-action-bar"><button className="button assignment-submit" type="button" onClick={() => setDefects((current) => current.length >= 10 ? current : [...current, newDefect(existingCount + current.length + 1, defaultArea, matchedExternalArea)])} disabled={defects.length >= 10}>+ Add Another Defect</button></div>
      <input type="hidden" name="defects" value={JSON.stringify(defects.map(({ area, item, issue, note, location, block, level, wing }) => {
        // The job inherits the source complaint's full location. Do not prefix
        // it again and truncate a 500-character original inspection remark.
        const place = area === "Common Area" && location !== inspectionDefect?.location ? (detailedLocations.includes(location) ? `Block ${block} · Level ${level}${["Lobby", "Balcony"].includes(location) ? "" : ` · Wing ${wing}`} · ${location}` : location) : "";
        return { area, item, issue, note: place ? `${place}${note ? ` · ${note}` : ""}` : note };
      }))} />
      {defects.map((defect, index) => {
        const items = Object.keys(assignmentOptions[defect.area]);
        const issues = assignmentOptions[defect.area][defect.item];
        const needsOtherDetails = defect.item === "Other" || defect.issue === "Other";
        return <div className="field-wide confirmed-defect-card" key={defect.key}>
          <div className="confirmed-defect-heading"><h4>Defect {existingCount + index + 1}</h4>{defects.length > 1 && <button className="button secondary button-compact" type="button" onClick={() => setDefects((current) => current.filter((entry) => entry.key !== defect.key))}>Remove</button>}</div>
          <div className="form-grid">
            <label className="field"><span>Area *</span><select value={defect.area} onChange={(event) => updateDefect(defect.key, { area: event.target.value as DefectArea })}>{Object.keys(defectOptions).map((value) => <option key={value}>{value}</option>)}</select></label>
            {defect.area === "Common Area" && <label className="field"><span>Common Area Location *</span><select value={defect.location} onChange={(event) => updateDefect(defect.key, { location: event.target.value })} required><option value="">Choose location</option>{inspectionDefect && !commonAreaLocations.includes(inspectionDefect.location) && <option value={inspectionDefect.location}>{inspectionDefect.location}</option>}{commonAreaLocations.map((value) => <option key={value}>{value}</option>)}</select></label>}
            {defect.area === "Common Area" && detailedLocations.includes(defect.location) && <>
              <label className="field"><span>Location Block *</span><select required value={defect.block} onChange={event => updateDefect(defect.key, { block: event.target.value })}><option value="">Choose block</option>{["A", "B", "C", "D"].map(value => <option key={value} value={value}>Block {value}</option>)}</select></label>
              <label className="field"><span>Location Level *</span><select required value={defect.level} onChange={event => updateDefect(defect.key, { level: event.target.value })}><option value="">Choose level</option>{[1,2,3,4,5,6,7,8].map(value => <option key={value} value={value}>Level {value}</option>)}</select></label>
              {!["Lobby", "Balcony"].includes(defect.location) && <label className="field"><span>Location Wing *</span><select required value={defect.wing} onChange={event => updateDefect(defect.key, { wing: event.target.value })}><option value="">Choose wing</option>{["A", "B"].map(value => <option key={value} value={value}>Wing {value}</option>)}</select></label>}
            </>}
            <label className="field"><span>Defect Item *</span><select value={defect.item} onChange={(event) => updateDefect(defect.key, { item: event.target.value })}>{items.map((value) => <option key={value}>{value}</option>)}</select></label>
            <label className="field"><span>Problem *</span><select value={defect.issue} onChange={(event) => updateDefect(defect.key, { issue: event.target.value })}>{issues.map((value) => <option key={value}>{value}</option>)}</select></label>
            <label className="field field-wide"><span>{needsOtherDetails ? "Describe Other Problem *" : "Location / Note"}</span>{inspectionDefect && defect.item === inspectionDefect.item ? <textarea rows={3} value={defect.note} onChange={(event) => updateDefect(defect.key, { note: event.target.value })} maxLength={500} required={needsOtherDetails}/> : <input value={defect.note} onChange={(event) => updateDefect(defect.key, { note: event.target.value })} maxLength={500} required={needsOtherDetails} placeholder={needsOtherDetails ? "Write the problem clearly, for example: broken door stopper" : "Example: Near window, beside main door"}/>}</label>
          </div>
        </div>;
      })}
      {requiresAppointment && <>
        <div className="field field-wide"><h4>{existingCount ? "Add another maintenance appointment" : "Maintenance Appointment"}</h4><p className="subtle">The tenant&apos;s preferred availability is prefilled. Change it only when the tenant confirms a different visit time.</p></div>
        <label className="field"><span>Maintenance Date *</span><input name="appointmentDate" type="date" required defaultValue={preferredAppointment?.date || preferredDate || ""}/></label>
        <label className="field"><span>Maintenance Time *</span><select name="appointmentTime" defaultValue={preferredAppointment?.time || ""} required><option value="">Choose a time slot</option>{appointmentTimeSlots.map((slot) => <option key={slot.value} value={slot.value}>{slot.label}</option>)}</select></label>
      </>}
      <label className="field"><span>Assigned Staff *</span><select name="staffId" required><option value="">Choose eligible staff</option>{eligible.map((staff) => <option key={staff.id} value={staff.id}>{staff.full_name}</option>)}</select></label>
      <label className="field field-wide"><span>Remarks</span><textarea name="remarks" rows={3} maxLength={1000}/></label>
      <div className="field field-wide assignment-final-action"><AssignmentSubmitButton defectCount={defects.length}/></div>
    </form>
  );
}
