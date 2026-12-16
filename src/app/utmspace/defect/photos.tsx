// Keep private, authenticated evidence requests on the same origin. The Next
// optimizer must not fetch these routes without the signed-in user's session.
/* eslint-disable @next/next/no-img-element */
import { formatDate } from "@/lib/phase2";
import type { UtmspaceDefectDetail } from "@/lib/utmspace-defect";
import type { UtmspacePhoto } from "@/lib/utmspace-photos";

/** Display only the evidence projection associated with this exact authorized
 * record. The separate server loader/delivery route enforces access to bytes;
 * checking the detail snapshot here also prevents attaching a photo from a
 * different job or complaint if the two reads disagree.
 *
 * A completion photo's job association is recorded, but its individual
 * completion timeline event is not. Show the job's evidence separately rather
 * than guessing that a photo belongs to a particular historical transition.
 */
export function UtmspaceDefectPhotos({detail,photos}:{detail:UtmspaceDefectDetail;photos:readonly UtmspacePhoto[]|null}) {
  const complaintReference=detail.kind==="complaint" ? detail.reference : detail.linked_complaint?.reference;
  const jobs=new Set(detail.kind==="job" ? [detail.reference] : detail.linked_jobs.map(job=>job.reference));
  if (photos===null || photos.some(photo=>photo.kind==="original" ? (photo.reference!==complaintReference || (photo.display!=="image" && photo.display!=="link"))
    : photo.kind!=="completion" || photo.display!=="image" || !photo.jobReference || !jobs.has(photo.jobReference) || photo.reference!==photo.jobReference)) {
    return <section className="panel utm-defect-evidence" aria-labelledby="utm-defect-evidence-heading">
      <h3 id="utm-defect-evidence-heading">Photo evidence</h3>
      <p className="subtle" role="status">Photo evidence is currently unavailable. Please reopen the record.</p>
    </section>;
  }
  const originals=photos.filter(photo=>photo.kind==="original");
  const completions=photos.filter(photo=>photo.kind==="completion");
  const originalLinks=originals.filter(photo=>photo.display==="link");
  const originalImages=originals.filter(photo=>photo.display==="image");
  return <>
    <section className="panel utm-defect-evidence" aria-labelledby="utm-student-photo-heading">
      <h3 id="utm-student-photo-heading">Student-submitted photos</h3>
      {originals.length ? <>
        {originalImages.length>0 && <div className="photo-grid utm-original-photo-grid">{originalImages.map(photo=><a key={photo.id} href={photo.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer"><img src={photo.url} alt="Student-submitted complaint photo" width={240} height={180} loading="lazy" decoding="async" referrerPolicy="no-referrer" style={{objectFit:"cover"}}/></a>)}</div>}
        {originalLinks.length>0 && <div className="utm-original-photo-links">
          {originalLinks.map(photo=><a key={photo.id} className="button secondary button-link" href={photo.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">Open Complaint Photo ↗</a>)}
          <p className="subtle">Google Drive access may be required.</p>
        </div>}
      </> : <p className="subtle">No original complaint photo recorded.</p>}
    </section>
    <section className="panel utm-defect-evidence" aria-labelledby="utm-completion-photo-heading">
      <h3 id="utm-completion-photo-heading">Maintenance completion photos</h3>
      {completions.length ? <div className="utm-completion-groups">
        {[...jobs].map(reference=>{
          const group=completions.filter(photo=>photo.jobReference===reference);
          if(!group.length) return null;
          return <div className="utm-completion-group" key={reference}>
            {detail.kind==="complaint" && <h4>{reference}</h4>}
            <div className="photo-grid">{group.map((photo,index)=><a key={photo.id} href={photo.url} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label={`Open maintenance completion photo ${index+1} for ${reference}`}>
              <img src={photo.url} alt="Maintenance completion photo" width={240} height={180} loading="lazy" decoding="async" referrerPolicy="no-referrer" style={{objectFit:"cover"}}/>
              {photo.createdAt && <span>Recorded {formatDate(photo.createdAt)}</span>}
            </a>)}</div>
          </div>;
        })}
      </div> : <p className="subtle">No completion photos recorded.</p>}
    </section>
  </>;
}
