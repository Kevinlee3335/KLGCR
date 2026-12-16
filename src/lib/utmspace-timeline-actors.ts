// The database projection is responsible for authorizing each actor and proving
// the historical identity. Never copy arbitrary history notes or infer a past
// actor/assignee from the current record. Optional fields support older RPCs
// during a rolling deployment; explicit null means no publishable identity.
const attributionKeys = ["actor_name", "assigned_to_name", "previous_assignee_name", "performed_by_name"] as const;
export type UtmspaceTimelineAttribution = Partial<Record<typeof attributionKeys[number], string|null>>;

/** Defensive presentation boundary for the role-gated, recorded profile names. */
export function checkedUtmspaceTimelineName(value:unknown):string|null {
  return typeof value==="string" && value.length>0 && value.length<=160
    && value.trim()===value
    && /\p{L}/u.test(value)
    && /^[\p{L}\p{M} .'’/·-]+$/u.test(value)
    && !/[\r\n]/.test(value) ? value : null;
}

export function checkedUtmspaceTimelineAttribution(event:Record<string,unknown>):UtmspaceTimelineAttribution {
  const names:UtmspaceTimelineAttribution={};
  for(const key of attributionKeys) {
    if(Object.prototype.hasOwnProperty.call(event,key)) names[key]=checkedUtmspaceTimelineName(event[key]);
  }
  return names;
}
