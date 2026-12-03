// Data contracts for the four Academic Reports.
//
// Each report has its own type, and the two STUDENT contracts deliberately have
// no field that could carry an answer key: their options say which one the
// student SELECTED, never which one is correct, and there is no other
// participant. A student template therefore cannot print a correct answer even
// by mistake - the data simply is not there. Lecturer contracts carry the
// answer key but never a student identity or an individual answer.

/** One answer option as printed on a lecturer report (letter A, B, C, ...). */
export type ReportOption = {
  letter: string;
  text: string;
  isCorrect: boolean;
};

export type LecturerQuizReport = {
  kind: "lecturer-quiz";
  title: string;
  subjectName: string | null;
  questions: Array<{
    number: number;
    text: string;
    options: ReportOption[];
  }>;
};

/**
 * A question's success rate. `no-responses` is a distinct state, never 0%:
 * 0% means people answered and all were wrong, which is a different fact.
 */
export type SuccessRate =
  | { kind: "rate"; correct: number; answered: number; percent: number }
  | { kind: "no-responses" };

export type LecturerHootReport = {
  kind: "lecturer-hoot";
  title: string;
  session: {
    pin: string;
    completedAt: Date;
    /** Questions in the game vs. questions actually shown before it ended. */
    totalQuestions: number;
    presentedQuestions: number;
  };
  questions: Array<{
    number: number;
    text: string;
    options: ReportOption[];
    successRate: SuccessRate;
  }>;
};

export type ReportStudentIdentity = {
  firstName: string;
  lastName: string;
  username: string;
};

/**
 * One answer option as printed on a STUDENT report: whether this student
 * selected it - and nothing about whether it is correct.
 */
export type StudentOption = {
  letter: string;
  text: string;
  selected: boolean;
};

/**
 * What happened to one question for this student. "answered" means at least
 * one option is selected; "not-presented" only where the record proves the
 * question closed before the student joined (HootArena).
 */
export type StudentAnswerStatus = "answered" | "not-answered" | "not-presented";

export type StudentReportQuestion = {
  number: number;
  text: string;
  options: StudentOption[];
  status: StudentAnswerStatus;
};

export type StudentQuizReport = {
  kind: "student-quiz";
  title: string;
  student: ReportStudentIdentity;
  submittedAt: Date;
  /**
   * true for attempts submitted before submission snapshots existed: question
   * and option wording comes from the current quiz, and the document says so.
   */
  reconstructed: boolean;
  questions: StudentReportQuestion[];
};

export type StudentHootReport = {
  kind: "student-hoot";
  title: string;
  student: ReportStudentIdentity;
  sessionDate: Date;
  questions: StudentReportQuestion[];
};

export type AnyReport = LecturerQuizReport | LecturerHootReport | StudentQuizReport | StudentHootReport;
