import { Link } from "react-router-dom";

export function HelpContent() {
  return (
    <>
      <section className="help-section" id="getting-started">
        <h2>Start here</h2>
        <ol className="help-steps">
          <li>
            <strong>Set up your plan.</strong> In <Link to="/plan">My Plan</Link>, create a group,
            add a session to it, then add exercises to that session. If your plan is already set up,
            you can skip this step.
          </li>
          <li>
            <strong>Choose a workout.</strong> Open <Link to="/">Workout</Link>, select a group and
            a day, start the session, then choose an exercise from the list.
          </li>
          <li>
            <strong>Log and finish.</strong> Enter the reps and weight you completed, then save each
            set. Return to Workout and end the session when you are done; its duration and recorded
            rest time will appear in History and Reports.
          </li>
        </ol>
      </section>

      <section className="help-section" id="plan">
        <h2>Organize your plan</h2>
        <p>
          Your plan has three levels: <strong>groups</strong> contain <strong>sessions</strong>,
          and sessions contain <strong>exercises</strong>. For example: “Strength block” → “Upper
          body” → “Bench press.” Groups and sessions can be expanded or collapsed.
        </p>
        <ul>
          <li>Use <strong>Add group</strong>, then expand a group to add sessions and expand a session to add exercises.</li>
          <li>When adding an exercise, choose a suggested name to reuse its muscle details and instructions, or enter a new exercise.</li>
          <li>Use <strong>Explore exercises by muscle</strong> to find exercises already in your plan.</li>
          <li>Move, edit, or remove plan items with the action icons. Removing an exercise or session keeps its logged history.</li>
          <li>Make a group public so others can import it. Imports are independent private copies; changes to either plan do not affect the other.</li>
        </ul>
        <p>
          For weight units and automatic session progression, open the{" "}
          <Link to="/plan/classic">full plan editor</Link> and find <strong>Plan Settings</strong>.
          Choose kg or lb, and optionally move to the next session each new day.
        </p>
      </section>

      <section className="help-section" id="workout">
        <h2>Choose and log a workout</h2>
        <p>
          On the Workout screen, choose a <strong>Group</strong> and <strong>Day</strong>. A suggested
          workout may appear; use its switch link if you want to follow it. Start the session before
          logging, then tap an exercise to open its logging screen. End the session from the Workout
          screen when you finish.
        </p>
        <ul>
          <li>Swipe between the exercise image, instructions, and progress graph. The three dots show which panel is selected.</li>
          <li>The exercise progress graph shows your maximum weight and reps by date. The left axis is weight; the right axis is reps. Each uses its own scale.</li>
          <li>Choose the <strong>Workout Date</strong> before logging. It defaults to today and determines which session’s sets and photos you are viewing.</li>
          <li>Enter reps and weight, then tap <strong>Add set</strong>. Reps are required; weight can be zero for an exercise with no added load.</li>
          <li>With <strong>Load Previous Data</strong> enabled, set rows are prefilled from a previous workout. Tap the checkmark to save a row, or <strong>+ Add Set</strong> for another. With it disabled, use the regular Add set form.</li>
          <li>Sets for the selected date appear below the form. Edit or delete a set there if you need to correct it.</li>
          <li>Add an optional photo and caption under <strong>Create Memories</strong>. Photos are saved with the selected workout date.</li>
        </ul>
      </section>

      <section className="help-section" id="timer">
        <h2>Rest timer and today’s volume</h2>
        <p>
          The floating widget stays available while you move around the app. Tap the timer to start;
          tap again to pause, then tap once more to reset. When <strong>Auto Timer</strong> is enabled,
          logging a set starts the timer for your rest.
        </p>
        <p>
          While a workout session is active, its elapsed <strong>Session</strong> time appears below
          the separately labeled <strong>Rest</strong> timer in the same circular widget.
        </p>
        <p>
          The volume badge shows your total lifted today. Tap it for a workout and exercise breakdown.
          Drag the widget to move it out of the way, or focus it and use the arrow keys.
        </p>
      </section>

      <section className="help-section" id="history">
        <h2>Review your progress</h2>
        <p>
          Open <Link to="/history">History</Link> from the bottom navigation. The calendar marks
          logged workout dates; select a date to see its sessions, exercises, sets, and volume. Search
          for an exercise to see its training dates and chart, then open it for detailed set history.
          Exercises with the same name are combined in history. Open a day and choose <strong>Share
          image</strong> to send its workout report or download the PNG to share later. Session
          duration and summed rest are shown alongside the workout details and report totals.
        </p>
        <p>
          Volume is the total weight multiplied by reps across your sets, displayed in tonnes.
          Exercise history can be edited; updates are reflected in your logs.
        </p>
      </section>

      <section className="help-section" id="profile">
        <h2>Profile and preferences</h2>
        <p>
          Select your profile icon in the top-right corner to update your personal details and
          appearance. Choose from Dark, Light, Ocean, Forest, Ember, and Lavender; your theme
          choice is saved to your account and remembered on this device for the signed-out screen.
          Preferences there also include <strong>Auto Timer</strong> and{" "}
          <strong>Load Previous Data</strong>; these save when changed. You can also log out from
          this page.
        </p>
      </section>
    </>
  );
}

export default function HelpPage() {
  return (
    <>
      <h1>Welcome to Gosu Gym</h1>
      <p className="muted help-intro">
        Build a plan, record your sets, and follow your progress. Use the bottom navigation for
        My Plan, Workout, and History; your profile and this guide are in the top-right menu.
      </p>
      <nav className="help-nav" aria-label="Help topics">
        <a href="#getting-started">Start here</a>
        <a href="#plan">My Plan</a>
        <a href="#workout">Logging workouts</a>
        <a href="#timer">Timer</a>
        <a href="#history">History</a>
        <a href="#profile">Profile</a>
      </nav>
      <HelpContent />
    </>
  );
}
