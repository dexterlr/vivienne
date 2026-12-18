import { assertClipRequest, clipHeaders } from "@/lib/codexforge/social-clips/http.server";
import { PrivateAlphaHttpError, readPrivateAlphaJsonBody } from "@/lib/codexforge/private-alpha/private-alpha-http.server";
import { DirectorError } from "@/lib/codexforge/creative-director/plan";
import { director } from "@/lib/codexforge/creative-director/store.server";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export async function POST(request:Request){
  try{
    assertClipRequest(request,true);
    const result=await director(await readPrivateAlphaJsonBody(request));
    return Response.json({ok:true,...result},{headers:clipHeaders});
  }catch(e){
    const known=e instanceof DirectorError, status=known || e instanceof PrivateAlphaHttpError?e.status:503;
    return Response.json({ok:false,error:known?e.message:status===413?"That stage is too large for a single save. Shorten the text and try again.":
      status<500?"Use a valid same-origin request from the local app.":"The saved plan could not be verified or written. Reopen before retrying."},{status,headers:clipHeaders});
  }
}
