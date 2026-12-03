import { redirect } from "next/navigation";
import { getCurrentStudent } from "@/lib/session";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Logo } from "@/components/Logo";
import { QuizIntegrityGuard } from "./QuizIntegrityGuard";

// Second line of defense behind proxy.ts: every server render under the
// quiz-taking area re-checks the session before touching any attempt data.
//
// Distraction-free shell: the only header content is the SkillArena logo and
// the theme toggle - none of the regular dashboard navigation. The logo is
// deliberately not a link, so nothing in the header leads out of a quiz.
//
// The anti-cheat guard lives here (not in the question page) so it survives
// question-to-question navigation; it only arms itself on /q/* and /review.
export default async function QuizLayout({ children, params }: LayoutProps<"/quiz/[id]">) {
  const [student, { id }] = await Promise.all([getCurrentStudent(), params]);
  if (!student) redirect("/login");

  return (
    <QuizIntegrityGuard quizId={id}>
    <div className="sa-quiz">
      <div className="sa-quiz-bg" aria-hidden>
        <svg viewBox="0 0 1600 900" preserveAspectRatio="none" fill="none">
          <path d="M-10 640 C 140 560, 230 420, 300 230" />
          <path d="M1610 360 C 1480 470, 1400 640, 1380 905" />
        </svg>
      </div>
      <header className="sa-quiz-header">
        <span className="sa-quiz-brand" aria-label="SkillArena">
          <Logo size={34} priority />
        </span>
        <ThemeToggle />
      </header>
      <main className="sa-quiz-main">{children}</main>
    </div>
    </QuizIntegrityGuard>
  );
}
