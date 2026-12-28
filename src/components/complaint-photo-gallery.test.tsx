import { render,screen,fireEvent } from "@testing-library/react";
import { expect,it } from "vitest";
import { ComplaintPhotoGallery } from "./complaint-photo-gallery";
it("keeps successful photos in the system and exposes the original only after unavailable preview",()=>{
  render(<ComplaintPhotoGallery urls={["/api/complaint-photo?complaintId=test&index=0","/api/complaint-photo?complaintId=test&index=1"]} fallbackUrls={["https://drive.google.com/open?id=source1","https://drive.google.com/open?id=source2"]}/>);
  expect(screen.queryByRole("link",{name:"Open original attachment"})).not.toBeInTheDocument();
  fireEvent.error(screen.getByAltText("Complaint photo 2"));
  expect(screen.getByRole("link",{name:"Open original attachment"})).toHaveAttribute("href","https://drive.google.com/open?id=source2");
  expect(screen.getByRole("button",{name:"Enlarge photo 1"})).toBeInTheDocument();
});
