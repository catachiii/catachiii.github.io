$(document).ready(function () {
  // add toggle functionality to abstract, award and bibtex buttons
  $("a.abstract").click(function () {
    $(this).parent().parent().find(".abstract.hidden").toggleClass("open");
    $(this).parent().parent().find(".award.hidden.open").toggleClass("open");
    $(this).parent().parent().find(".bibtex.hidden.open").toggleClass("open");
  });
  $("a.award").click(function () {
    $(this).parent().parent().find(".abstract.hidden.open").toggleClass("open");
    $(this).parent().parent().find(".award.hidden").toggleClass("open");
    $(this).parent().parent().find(".bibtex.hidden.open").toggleClass("open");
  });
  $("a.bibtex").click(function () {
    $(this).parent().parent().find(".abstract.hidden.open").toggleClass("open");
    $(this).parent().parent().find(".award.hidden.open").toggleClass("open");
    $(this).parent().parent().find(".bibtex.hidden").toggleClass("open");
  });
  $("a").removeClass("waves-effect waves-light");

  // Typing effect: a paragraph marked `{: .typewriter}` (the greeting on the about page) is typed
  // out letter by letter behind a blinking caret. The untyped letters stay in place, invisible, so
  // nothing moves while it types. Skipped for prefers-reduced-motion and for anything but plain text.
  document.querySelectorAll(".typewriter").forEach(function (el) {
    var text = el.textContent.trim();
    if (!text || el.children.length || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.classList.add("is-typed");
      return;
    }

    var spoken = document.createElement("span"); // what screen readers get: the whole line, once
    spoken.className = "sr-only";
    spoken.textContent = text;
    var typed = document.createElement("span");
    var caret = document.createElement("span");
    caret.className = "typewriter-caret";
    var rest = document.createElement("span");
    rest.className = "typewriter-rest";
    rest.textContent = text;
    [typed, caret, rest].forEach(function (part) {
      part.setAttribute("aria-hidden", "true");
    });
    el.textContent = "";
    el.append(spoken, typed, caret, rest);
    el.classList.add("is-typing");

    var count = 0;
    function type() {
      count += 1;
      typed.textContent = text.slice(0, count);
      rest.textContent = text.slice(count);
      if (count < text.length) {
        // An uneven rhythm, with a breath after each word, reads as a hand and not a machine.
        var pause = text[count - 1] === " " ? 160 : 0;
        window.setTimeout(type, 55 + Math.random() * 75 + pause);
      } else {
        el.classList.replace("is-typing", "is-typed");
        // The caret blinks a little longer, fades (see _base.scss), and the paragraph is plain text again.
        caret.addEventListener("animationend", function (event) {
          if (event.animationName === "typewriter-caret-out") el.textContent = text;
        });
      }
    }
    window.setTimeout(type, 600);
  });

  // Scrollable news list: fade the edge that has more items beyond it (see .news in _base.scss).
  // The fade grows with the distance left to scroll, so it eases in and out instead of switching.
  // While there is more below, an "older news" cue sits on the faded edge; clicking it scrolls on.
  document.querySelectorAll(".news .table-responsive").forEach(function (list) {
    var MAX_FADE = 64; // px
    var more = document.createElement("button");
    more.type = "button";
    more.className = "news-more";
    more.setAttribute("aria-label", "Show older news");
    more.innerHTML = 'older news <i class="ti ti-chevron-down" aria-hidden="true"></i>';
    more.addEventListener("click", function () {
      var calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      list.scrollBy({ top: list.clientHeight * 0.7, behavior: calm ? "auto" : "smooth" });
    });
    list.parentNode.appendChild(more);

    function update() {
      var above = list.scrollTop;
      var below = list.scrollHeight - list.clientHeight - list.scrollTop;
      list.style.setProperty("--news-fade-top", Math.min(Math.max(above, 0), MAX_FADE) + "px");
      list.style.setProperty("--news-fade-bottom", Math.min(Math.max(below, 0), MAX_FADE) + "px");
      // Nothing (left) to scroll to: the cue goes, and leaves the tab order with it.
      more.classList.toggle("is-hidden", below < 8);
    }
    list.addEventListener("scroll", update, { passive: true });
    if (typeof ResizeObserver === "function") new ResizeObserver(update).observe(list);
    update();
  });

  // bootstrap-toc
  if ($("#toc-sidebar").length) {
    // remove related publications years from the TOC
    $(".publications h2").each(function () {
      $(this).attr("data-toc-skip", "");
    });
    var navSelector = "#toc-sidebar";
    var $myNav = $(navSelector);
    Toc.init($myNav);
    $("body").scrollspy({
      target: navSelector,
    });
  }

  // add css to jupyter notebooks
  const cssLink = document.createElement("link");
  cssLink.href = "../css/jupyter.css";
  cssLink.rel = "stylesheet";
  cssLink.type = "text/css";

  let jupyterTheme = determineComputedTheme();

  $(".jupyter-notebook-iframe-container iframe").each(function () {
    $(this).contents().find("head").append(cssLink);

    if (jupyterTheme == "dark") {
      $(this).bind("load", function () {
        $(this).contents().find("body").attr({
          "data-jp-theme-light": "false",
          "data-jp-theme-name": "JupyterLab Dark",
        });
      });
    }
  });

  // trigger popovers
  $('[data-toggle="popover"]').popover({
    trigger: "hover",
  });
});
