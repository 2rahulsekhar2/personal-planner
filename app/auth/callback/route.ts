import { NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { supabaseServer } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  // Email links carry token_hash (set in the Supabase email template): it works in any browser,
  // while a PKCE code only works in the browser that asked for it (not the PWA → mail app → Safari hop).
  const tokenHash = searchParams.get("token_hash");
  if (code || tokenHash) {
    const supabase = await supabaseServer();
    const { error } = tokenHash
      ? await supabase.auth.verifyOtp({ token_hash: tokenHash, type: (searchParams.get("type") ?? "email") as EmailOtpType })
      : await supabase.auth.exchangeCodeForSession(code!);
    // "next" is matched against a fixed value, never used as a URL, so it can't redirect off-site.
    if (!error) return NextResponse.redirect(`${origin}/${searchParams.get("next") === "password" ? "?password" : ""}`);
  }
  return NextResponse.redirect(`${origin}/login?error=1`);
}
