/**
 * "Continue with Google", in Google's light style: https://developers.google.com/identity/branding-guidelines
 * google-g.png is cut from Google's own download (signin-assets.zip, Android + Web, Light, @4x). Do not redraw or
 * recolour it. PNG, not their SVG: that one draws its gradient with foreignObject, which Safari does not show reliably.
 */
import googleG from './google-g.png';

export function GoogleButton({ onClick }: { onClick(): void }) {
  return (
    <button type="button" className="google" onClick={onClick}>
      <img src={googleG} alt="" width={20} height={20} />
      Continue with Google
    </button>
  );
}
