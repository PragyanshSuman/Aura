// The public-domain shelf: something beautiful to read before importing anything.
// The first fifteen also stand in the reading room.
const C = (id, title, author, genres) => ({ id, title, author, genres });
export const CLASSICS = [
  C(1342, "Pride and Prejudice", "Jane Austen", ["Romance", "Classic"]),
  C(11, "Alice's Adventures in Wonderland", "Lewis Carroll", ["Children's", "Classic", "Adventure"]),
  C(84, "Frankenstein", "Mary Shelley", ["Gothic", "Sci-Fi", "Classic"]),
  C(1661, "The Adventures of Sherlock Holmes", "Arthur Conan Doyle", ["Mystery", "Classic"]),
  C(64317, "The Great Gatsby", "F. Scott Fitzgerald", ["Classic", "Romance"]),
  C(2701, "Moby Dick", "Herman Melville", ["Adventure", "Classic"]),
  C(345, "Dracula", "Bram Stoker", ["Gothic", "Classic"]),
  C(1260, "Jane Eyre", "Charlotte Brontë", ["Romance", "Gothic", "Classic"]),
  C(98, "A Tale of Two Cities", "Charles Dickens", ["Classic"]),
  C(174, "The Picture of Dorian Gray", "Oscar Wilde", ["Gothic", "Classic"]),
  C(768, "Wuthering Heights", "Emily Brontë", ["Romance", "Gothic", "Classic"]),
  C(2554, "Crime and Punishment", "Fyodor Dostoyevsky", ["Classic", "Mystery"]),
  C(1184, "The Count of Monte Cristo", "Alexandre Dumas", ["Adventure", "Classic"]),
  C(1322, "Leaves of Grass", "Walt Whitman", ["Poetry"]),
  C(1727, "The Odyssey", "Homer", ["Adventure", "Poetry", "Classic"]),
  C(35, "The Time Machine", "H. G. Wells", ["Sci-Fi"]),
  C(36, "The War of the Worlds", "H. G. Wells", ["Sci-Fi"]),
  C(164, "Twenty Thousand Leagues Under the Sea", "Jules Verne", ["Sci-Fi", "Adventure"]),
  C(103, "Around the World in Eighty Days", "Jules Verne", ["Adventure"]),
  C(120, "Treasure Island", "Robert Louis Stevenson", ["Adventure", "Children's"]),
  C(43, "Strange Case of Dr Jekyll and Mr Hyde", "Robert Louis Stevenson", ["Gothic", "Mystery"]),
  C(2852, "The Hound of the Baskervilles", "Arthur Conan Doyle", ["Mystery"]),
  C(155, "The Moonstone", "Wilkie Collins", ["Mystery"]),
  C(1952, "The Yellow Wallpaper", "Charlotte Perkins Gilman", ["Gothic"]),
  C(158, "Emma", "Jane Austen", ["Romance", "Classic"]),
  C(161, "Sense and Sensibility", "Jane Austen", ["Romance"]),
  C(1400, "Great Expectations", "Charles Dickens", ["Classic"]),
  C(76, "Adventures of Huckleberry Finn", "Mark Twain", ["Adventure", "Classic"]),
  C(74, "The Adventures of Tom Sawyer", "Mark Twain", ["Adventure", "Children's"]),
  C(16, "Peter Pan", "J. M. Barrie", ["Children's", "Adventure"]),
  C(55, "The Wonderful Wizard of Oz", "L. Frank Baum", ["Children's", "Adventure"]),
  C(996, "Don Quixote", "Miguel de Cervantes", ["Adventure", "Classic"]),
  C(219, "Heart of Darkness", "Joseph Conrad", ["Classic", "Adventure"]),
  C(5200, "Metamorphosis", "Franz Kafka", ["Classic"]),
  C(2600, "War and Peace", "Leo Tolstoy", ["Classic"]),
  C(1513, "Romeo and Juliet", "William Shakespeare", ["Drama", "Romance"]),
  C(1524, "Hamlet", "William Shakespeare", ["Drama"]),
  C(1497, "The Republic", "Plato", ["Philosophy"]),
  C(1232, "The Prince", "Niccolò Machiavelli", ["Philosophy"]),
];
export const GENRES = ["Adventure", "Classic", "Gothic", "Romance", "Mystery", "Sci-Fi"];
export const MORE_GENRES = ["Poetry", "Drama", "Philosophy", "Children's"];

export const QUOTES = [
  ["So many books, so little time.", "Frank Zappa"],
  ["A reader lives a thousand lives before he dies.", "George R. R. Martin"],
  ["There is no friend as loyal as a book.", "Ernest Hemingway"],
  ["Books are a uniquely portable magic.", "Stephen King"],
  ["I have always imagined that Paradise will be a kind of library.", "Jorge Luis Borges"],
  ["Once you learn to read, you will be forever free.", "Frederick Douglass"],
  ["A room without books is like a body without a soul.", "Marcus Tullius Cicero"],
  ["Reading is to the mind what exercise is to the body.", "Joseph Addison"],
  ["We read to know we are not alone.", "William Nicholson"],
  ["Think before you speak. Read before you think.", "Fran Lebowitz"],
  ["Today a reader, tomorrow a leader.", "Margaret Fuller"],
  ["The more that you read, the more things you will know.", "Dr. Seuss"],
];

export function greeting(d = new Date()) {
  const hr = d.getHours();
  if (hr >= 5 && hr <= 11) return ["A quiet start to the day.", "Your next chapter is waiting."];
  if (hr >= 12 && hr <= 16) return ["A little time for yourself.", "Your next chapter is waiting."];
  if (hr >= 17 && hr <= 21) return ["The evening is yours.", "Settle in. Your next chapter is waiting."];
  return ["One more chapter?", "The house is quiet. Your book isn't."];
}
export function quoteOfTheDay(d = new Date()) {
  const start = new Date(d.getFullYear(), 0, 0);
  const day = Math.floor((d - start) / 86400000);
  return QUOTES[day % QUOTES.length];
}
