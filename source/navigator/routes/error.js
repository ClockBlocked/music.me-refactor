/**
 * navigator/routes/error.js — Not-found page
 * ---------------------------------------------------------------------------
 * Static 404 screen with delegated actions back to Home or history.
 */
class Error404 {
  constructor(ui) {
    this.ui = ui;
  }

  render() {
    return `
      <div data-page="404" class="page animate-fadeInUp">
        <div class="wrap">
          <div class="code">404</div>
          <h1 class="title">Page Not Found</h1>
          <p class="desc">The page you're looking for doesn't exist or may have been moved.</p>
          <div class="actions">
            <button type="button" data-action="go-home" class="home">🏠 Take me Home</button>
            <button type="button" data-action="go-back" class="back">↩ Go Back</button>
          </div>
          <div class="note"><p>Error 404 - The requested resource could not be found.</p></div>
        </div>
      </div>`;
  }
}
